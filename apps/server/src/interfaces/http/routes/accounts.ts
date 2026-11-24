import { avatarExtension, type AvatarImage, type FriendsService, type PublicProfileView } from '@ticktale/accounts';
import type { AccountId, GameId } from '@ticktale/core';
import {
  accountGamesResponseSchema, accountProfileSchema, accountStatsSchema, avatarFrameListResponseSchema,
  bubbleThemeListResponseSchema,
  gameDetailSchema, gameFavoriteResponseSchema,
  gameJournalPageSchema, publicAccountProfileResponseSchema, updateAvatarRequestSchema, updateDisplayNameRequestSchema,
  updateMyAvatarFrameRequestSchema, updateMyBubbleThemeRequestSchema, updateRecordsVisibilityRequestSchema,
  type UpdateAvatarRequest, type UpdateDisplayNameRequest, type UpdateMyAvatarFrameRequest,
  type UpdateMyBubbleThemeRequest, type UpdateRecordsVisibilityRequest,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import {
  authenticate, guardRateLimit, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest,
} from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleAccountsRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
  recordsLimiter: RateLimiter,
): Promise<boolean> {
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

  const frameMatch = /^\/api\/avatar-frames\/([^/]+)\/([0-9a-f]{16})\.(png|jpg|gif|webp)$/.exec(path);
  if (method === 'GET' && frameMatch) {
    await authenticate(req, deps);
    const image = await deps.avatarFrames.getImage(pathIdentifier(frameMatch[1]!));
    sendVersionedImage(req, res, image, frameMatch[2]!, frameMatch[3]!, new HttpError(404, 'avatar-frame-not-found', 'avatar frame not found'));
    return true;
  }

  if (method === 'GET' && path === '/api/avatar-frames') {
    await authenticate(req, deps);
    sendJson(res, 200, avatarFrameListResponseSchema.parse({ frames: await deps.avatarFrames.list() }));
    return true;
  }

  const bubbleThemeImageMatch = /^\/api\/bubble-themes\/([^/]+)\/([0-9a-f]{16})\.(png|webp)$/.exec(path);
  if (method === 'GET' && bubbleThemeImageMatch) {
    await authenticate(req, deps);
    const image = await deps.bubbleThemes.getImage(pathIdentifier(bubbleThemeImageMatch[1]!));
    sendVersionedImage(req, res, image, bubbleThemeImageMatch[2]!, bubbleThemeImageMatch[3]!,
      new HttpError(404, 'bubble-theme-not-found', 'bubble theme not found'));
    return true;
  }

  if (method === 'GET' && path === '/api/bubble-themes') {
    await authenticate(req, deps);
    sendJson(res, 200, bubbleThemeListResponseSchema.parse({ themes: await deps.bubbleThemes.list() }));
    return true;
  }

  const statsMatch = /^\/api\/accounts\/([^/]+)\/stats$/.exec(path);
  if (method === 'GET' && statsMatch) {
    const viewer = await authenticate(req, deps);
    // 战绩读取按查看者共用一桶：代理后来源地址相同，原始路径又含账号/对局 id，两者都不适合做键。
    guardRateLimitKey(recordsLimiter, `records:${viewer.id}`);
    const targetId = pathIdentifier(statsMatch[1]!) as AccountId;
    const target = await deps.accounts.getPublicProfile(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    // 统计与对局列表使用同一口径：本人恒可见，其余按可见范围与好友关系判定。
    if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
      throw new HttpError(403, 'forbidden', 'stats are hidden');
    }
    sendJson(res, 200, accountStatsSchema.parse(await deps.gameStats.getStats(target.profile.id)));
    return true;
  }

  const gamesMatch = /^\/api\/accounts\/([^/]+)\/games$/.exec(path);
  if (method === 'GET' && gamesMatch) {
    const viewer = await authenticate(req, deps);
    guardRateLimitKey(recordsLimiter, `records:${viewer.id}`);
    const targetId = pathIdentifier(gamesMatch[1]!) as AccountId;
    const target = await deps.accounts.getPublicProfile(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
      throw new HttpError(403, 'forbidden', 'games are hidden');
    }
    sendJson(res, 200, accountGamesResponseSchema.parse(await deps.gameStats.getHistory(target.profile.id)));
    return true;
  }

  const journalMatch = /^\/api\/accounts\/([^/]+)\/games\/([^/]+)\/journal$/.exec(path);
  if (method === 'GET' && journalMatch) {
    const viewer = await authenticate(req, deps);
    guardRateLimitKey(recordsLimiter, `records:${viewer.id}`);
    const targetId = pathIdentifier(journalMatch[1]!) as AccountId;
    const gameId = pathIdentifier(journalMatch[2]!) as GameId;
    const target = await deps.accounts.getPublicProfile(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
      throw new HttpError(403, 'forbidden', 'journal is hidden');
    }
    // 真相日志比名单更敏感：除账号仍保留引用外，还要求查看者入座过该局（仓库内校验）。
    sendJson(res, 200, gameJournalPageSchema.parse(
      await deps.gameStats.getJournal(viewer.id, target.profile.id, gameId, journalCursor(url)),
    ));
    return true;
  }

  const detailMatch = /^\/api\/accounts\/([^/]+)\/games\/([^/]+)$/.exec(path);
  if (method === 'GET' && detailMatch) {
    const viewer = await authenticate(req, deps);
    guardRateLimitKey(recordsLimiter, `records:${viewer.id}`);
    const targetId = pathIdentifier(detailMatch[1]!) as AccountId;
    const gameId = pathIdentifier(detailMatch[2]!) as GameId;
    const target = await deps.accounts.getPublicProfile(targetId);
    if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
    if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
      throw new HttpError(403, 'forbidden', 'games are hidden');
    }
    // 只有目标账号仍保留该局引用时才返回详情，避免借公开主页枚举任意对局。
    sendJson(res, 200, gameDetailSchema.parse(await deps.gameStats.getDetail(target.profile.id, gameId)));
    return true;
  }

  const favoriteMatch = /^\/api\/accounts\/me\/games\/([^/]+)\/favorite$/.exec(path);
  if (favoriteMatch && (method === 'PUT' || method === 'DELETE')) {
    const profile = await authenticate(req, deps);
    const gameId = pathIdentifier(favoriteMatch[1]!) as GameId;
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

  if (method === 'PATCH' && path === '/api/accounts/me/avatar-frame') {
    const profile = await authenticate(req, deps);
    guardRateLimit(limiter, req, path);
    const input = parseBody<UpdateMyAvatarFrameRequest>(
      updateMyAvatarFrameRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const updated = await deps.accounts.updateAvatarFrame(profile.id, input.avatarFrameId);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
  }

  if (method === 'PATCH' && path === '/api/accounts/me/bubble-theme') {
    const profile = await authenticate(req, deps);
    guardRateLimit(limiter, req, path);
    const input = parseBody<UpdateMyBubbleThemeRequest>(
      updateMyBubbleThemeRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const updated = await deps.accounts.updateBubbleTheme(profile.id, input.bubbleThemeId);
    sendJson(res, 200, accountProfileSchema.parse(updated));
    return true;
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

/** 日志游标只接受非负安全整数；缺省从 0 开始，其它形态按请求错误处理。 */
function journalCursor(url: URL): number {
  const raw = url.searchParams.get('afterSeq');
  if (raw === null || raw === '') return 0;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'invalid-request', 'invalid journal cursor');
  return value;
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
