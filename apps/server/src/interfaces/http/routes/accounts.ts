import {
  avatarExtension, type AccountProfile, type AccountService, type AvatarImage, type FriendsService, type PublicProfileView,
} from '@ticktale/accounts';
import type { AccountId, GameId } from '@ticktale/core';
import {
  accountProfileSchema, accountStatsSchema, avatarFrameListResponseSchema,
  bubbleThemeListResponseSchema,
  cardBackListResponseSchema,
  gameFavoriteResponseSchema,
  publicAccountProfileResponseSchema, updateAvatarRequestSchema, updateDisplayNameRequestSchema,
  updateMyAvatarFrameRequestSchema, updateMyBubbleThemeRequestSchema, updateMyCardBackRequestSchema,
  updateLoadingAnimationRequestSchema, updateRecordsVisibilityRequestSchema,
  type UpdateAvatarRequest, type UpdateDisplayNameRequest, type UpdateMyAvatarFrameRequest,
  type UpdateMyBubbleThemeRequest, type UpdateMyCardBackRequest, type UpdateLoadingAnimationRequest, type UpdateRecordsVisibilityRequest,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import {
  authenticate, guardRateLimit, guardRateLimitKey, parseBody, pathIdentifier, sendJson,
  type RequestSchema, type RouteRequest,
} from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

/** 响应 schema 只需 parse；校验失败与成功分支都由各自协议 schema 决定。 */
interface ParseSchema {
  parse(value: unknown): unknown;
}

interface AccountAssetRoute {
  readonly imagePattern: RegExp;
  readonly listPath: string;
  readonly listKey: string;
  readonly listSchema: ParseSchema;
  readonly getImage: (deps: HttpDependencies, id: string) => Promise<AvatarImage | undefined>;
  readonly list: (deps: HttpDependencies) => Promise<readonly unknown[]>;
  readonly imageNotFound: () => HttpError;
}

const ACCOUNT_ASSET_ROUTES: readonly AccountAssetRoute[] = [
  {
    imagePattern: /^\/api\/avatar-frames\/([^/]+)\/([0-9a-f]{16})\.(png|jpg|gif|webp)$/,
    listPath: '/api/avatar-frames',
    listKey: 'frames',
    listSchema: avatarFrameListResponseSchema,
    getImage: (deps, id) => deps.avatarFrames.getImage(id),
    list: (deps) => deps.avatarFrames.list(),
    imageNotFound: () => new HttpError(404, 'avatar-frame-not-found', 'avatar frame not found'),
  },
  {
    imagePattern: /^\/api\/bubble-themes\/([^/]+)\/([0-9a-f]{16})\.(png|webp)$/,
    listPath: '/api/bubble-themes',
    listKey: 'themes',
    listSchema: bubbleThemeListResponseSchema,
    getImage: (deps, id) => deps.bubbleThemes.getImage(id),
    list: (deps) => deps.bubbleThemes.list(),
    imageNotFound: () => new HttpError(404, 'bubble-theme-not-found', 'bubble theme not found'),
  },
  {
    imagePattern: /^\/api\/card-backs\/([^/]+)\/([0-9a-f]{16})\.(png|webp)$/,
    listPath: '/api/card-backs',
    listKey: 'cardBacks',
    listSchema: cardBackListResponseSchema,
    getImage: (deps, id) => deps.cardBacks.getImage(id),
    list: (deps) => deps.cardBacks.list(),
    imageNotFound: () => new HttpError(404, 'card-back-not-found', 'card back not found'),
  },
];

/** 装扮 PATCH 共享流程：鉴权 → 限流 → 读体解析 → 更新选择 → 返回账号投影。 */
function createAssetSelectionRoute<TInput>(
  path: string,
  schema: RequestSchema<TInput>,
  update: (accounts: AccountService, profileId: AccountId, input: TInput) => Promise<AccountProfile>,
): (request: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) => Promise<boolean> {
  return async ({ req, res, method, path: requestPath }, deps, limiter) => {
    if (method !== 'PATCH' || requestPath !== path) return false;
    const profile = await authenticate(req, deps);
    guardRateLimit(limiter, req, requestPath);
    const input = parseBody<TInput>(schema, await readJsonBody(req, deps.bodyLimitBytes));
    const updated = await update(deps.accounts, profile.id, input);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
  };
}

const ASSET_SELECTION_ROUTES = [
  createAssetSelectionRoute<UpdateMyAvatarFrameRequest>(
    '/api/accounts/me/avatar-frame',
    updateMyAvatarFrameRequestSchema,
    (accounts, profileId, input) => accounts.updateAvatarFrame(profileId, input.avatarFrameId),
  ),
  createAssetSelectionRoute<UpdateMyBubbleThemeRequest>(
    '/api/accounts/me/bubble-theme',
    updateMyBubbleThemeRequestSchema,
    (accounts, profileId, input) => accounts.updateBubbleTheme(profileId, input.bubbleThemeId),
  ),
  createAssetSelectionRoute<UpdateMyCardBackRequest>(
    '/api/accounts/me/card-back',
    updateMyCardBackRequestSchema,
    (accounts, profileId, input) => accounts.updateCardBack(profileId, input.cardBackId),
  ),
  createAssetSelectionRoute<UpdateLoadingAnimationRequest>(
    '/api/accounts/me/loading-animation',
    updateLoadingAnimationRequestSchema,
    (accounts, profileId, input) => accounts.updateLoadingAnimation(profileId, input.loadingAnimation),
  ),
];

export async function handleAccountsRoutes(
  request: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
  recordsLimiter: RateLimiter,
): Promise<boolean> {
  const { req, res, method, path } = request;
  // 头像走独立资源：URL 内含内容版本，命中时长期缓存；换图后旧 URL 仍输出当前图，
  // 避免房间里缓存的旧成员投影变成破图。头像只对已登录账号开放，缓存也仅限私有。
  const avatarMatch = /^\/api\/avatars\/([^/]+)\/([0-9a-f]{16})\.(png|jpg|gif|webp)$/.exec(path);
  if (method === 'GET' && avatarMatch) {
    await authenticate(req, deps);
    const accountId = pathIdentifier(avatarMatch[1]!) as AccountId;
    const image = await deps.accounts.getAvatarImage(accountId);
    sendVersionedImage(req, res, image, avatarMatch[2]!, avatarMatch[3]!, new HttpError(404, 'account-not-found', 'avatar not found'));
    return true;
  }

  for (const asset of ACCOUNT_ASSET_ROUTES) {
    const imageMatch = asset.imagePattern.exec(path);
    if (method === 'GET' && imageMatch) {
      await authenticate(req, deps);
      const image = await asset.getImage(deps, pathIdentifier(imageMatch[1]!));
      sendVersionedImage(req, res, image, imageMatch[2]!, imageMatch[3]!, asset.imageNotFound());
      return true;
    }

    if (method === 'GET' && path === asset.listPath) {
      await authenticate(req, deps);
      sendJson(res, 200, asset.listSchema.parse({ [asset.listKey]: await asset.list(deps) }));
      return true;
    }
  }

  const statsMatch = /^\/api\/accounts\/([^/]+)\/stats$/.exec(path);
  if (method === 'GET' && statsMatch) {
    const viewer = await authenticate(req, deps);
    // 战绩读取按查看者共用一桶：代理后来源地址相同，原始路径又含账号/对局 id，两者都不适合做键。
    guardRateLimitKey(recordsLimiter, `records:${viewer.id}`);
    const targetId = pathIdentifier(statsMatch[1]!) as AccountId;
    const target = await deps.accounts.getPublicProfile(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    // 统计可见性：本人恒可见，其余按可见范围与好友关系判定。
    if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
      throw new HttpError(403, 'forbidden', 'stats are hidden');
    }
    sendJson(res, 200, accountStatsSchema.parse(await deps.gameStats.getStats(target.profile.id)));
    return true;
  }

  const favoriteMatch = /^\/api\/accounts\/me\/games\/([^/]+)\/favorite$/.exec(path);
  if (favoriteMatch && (method === 'PUT' || method === 'DELETE')) {
    const profile = await authenticate(req, deps);
    const gameId = pathIdentifier(favoriteMatch[1]!) as GameId;
    if (!await deps.gameArchive.detail({ kind: 'participant', accountId: profile.id }, gameId)) {
      throw new HttpError(404, 'game-record-not-found', 'game not found');
    }
    await deps.gameStats.setFavorite(profile.id, gameId, method === 'PUT');
    sendJson(res, 200, gameFavoriteResponseSchema.parse({ ok: true }));
    return true;
  }

  if (method === 'PATCH' && path === '/api/accounts/me') {
    const profile = await authenticate(req, deps);
    const input = parseBody<UpdateDisplayNameRequest>(
      updateDisplayNameRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const updated = await deps.accounts.updateDisplayName(profile.id, input.displayName);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
  }

  if (method === 'POST' && path === '/api/accounts/me/avatar') {
    const profile = await authenticate(req, deps);
    guardRateLimit(limiter, req, path);
    const input = parseBody<UpdateAvatarRequest>(
      updateAvatarRequestSchema,
      await readJsonBody(req, deps.avatarBodyLimitBytes),
    );
    const updated = await deps.accounts.updateAvatar(profile.id, input.avatar);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
  }

  for (const handleSelection of ASSET_SELECTION_ROUTES) {
    if (await handleSelection(request, deps, limiter)) return true;
  }

  if (method === 'PATCH' && path === '/api/accounts/me/records-visibility') {
    const profile = await authenticate(req, deps);
    const input = parseBody<UpdateRecordsVisibilityRequest>(
      updateRecordsVisibilityRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const updated = await deps.accounts.updateRecordsVisibility(profile.id, input.recordsVisibility);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
  }

  if (method === 'POST' && path === '/api/accounts/me/tutorial-seen') {
    const profile = await authenticate(req, deps);
    const updated = await deps.accounts.markTutorialSeen(profile.id);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
  }

  const publicProfileMatch = /^\/api\/accounts\/([^/]+)\/profile$/.exec(path);
  if (publicProfileMatch && method === 'GET') {
    const viewer = await authenticate(req, deps);
    const targetId = pathIdentifier(publicProfileMatch[1]!) as AccountId;
    const profile = await deps.accounts.getPublicProfile(targetId);
    sendJson(res, 200, publicAccountProfileResponseSchema.parse(profile
      ? {
        visible: true,
        profile: profile.profile,
        recordsHidden: await recordsHiddenFrom(deps.friends, viewer.id, profile),
      }
      : { visible: false }));
    return true;
  }
  return false;
}

/**
 * 战绩对当前查看者是否隐藏：本人恒可见；public 对所有人可见；
 * friends 取决于双方关系；private 对他人一律隐藏。
 */
async function recordsHiddenFrom(
  friends: FriendsService,
  viewerId: AccountId,
  target: PublicProfileView,
): Promise<boolean> {
  if (target.profile.id === viewerId || target.recordsVisibility === 'public') return false;
  if (target.recordsVisibility === 'private') return true;
  return !(await friends.areFriends(viewerId, target.profile.id));
}

/** 头像与头像框共用：版本命中即可长期缓存；旧版本 URL 仍输出当前图但不缓存。 */
function sendVersionedImage(
  req: RouteRequest['req'],
  res: RouteRequest['res'],
  image: AvatarImage | undefined,
  requestedVersion: string,
  requestedExtension: string,
  missing: HttpError,
): void {
  if (!image) throw missing;
  const current = image.version === requestedVersion && avatarExtension(image.mime) === requestedExtension;
  const etag = `"${image.version}"`;
  const headers = {
    'Content-Type': image.mime,
    'Cache-Control': current ? 'private, max-age=31536000, immutable' : 'no-store',
    ETag: etag,
  };
  if (matchesEtag(req.headers['if-none-match'], etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': image.bytes.length });
  res.end(image.bytes);
}

/** If-None-Match 是逗号分隔列表，可带 W/ 弱前缀；头像与头像框都只按内容版本做弱比较。 */
function matchesEtag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((candidate) => {
    const value = candidate.trim();
    return value === '*' || value.replace(/^W\//, '') === etag;
  });
}
