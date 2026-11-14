import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { publicError, sameOrigin, type AccountEvent, type Application } from '@ticktale/communication';
import type {
  AccountAdministrationService, AccountService, AiPresetService, AiSettingsService, FriendsService, GameStatsService,
  InvitationCodeService, PublicProfileView, SessionService,
} from '@ticktale/accounts';
import { avatarExtension, projectedPublicProfile } from '@ticktale/accounts';
import type { AccountId, GameId } from '@ticktale/core';
import type { RoomAdministration } from '@ticktale/room';
import {
  PROTOCOL_VERSION, activeRoomResponseSchema, publicConfigSchema, createRoomRequestSchema, joinRoomRequestSchema, roomRequestSchema, roomViewSchema, listRoomsResponseSchema, listRoomsRequestSchema,
  accountProfileSchema, captchaChallengeSchema, currentAccountResponseSchema, loginRequestSchema,
  loginResponseSchema, logoutResponseSchema, registerRequestSchema, registerResponseSchema,
  publicAccountProfileResponseSchema, updateAvatarRequestSchema, updateDisplayNameRequestSchema,
  updateRecordsVisibilityRequestSchema, accountStatsSchema,
  aiSettingsResponseSchema, updateAiSettingsRequestSchema, deleteAiSettingsResponseSchema,
  aiPresetListResponseSchema,
  accountGamesResponseSchema, gameFavoriteResponseSchema,
  friendSearchRequestSchema, friendSearchResponseSchema, friendListResponseSchema, friendRequestListResponseSchema,
  sendFriendRequestSchema, sendFriendRequestResponseSchema, acceptFriendResponseSchema, friendRequestResolvedResponseSchema,
  removeFriendResponseSchema, sendFriendInvitationSchema, friendInvitationResponseSchema, friendInvitationListResponseSchema,
  friendPendingCountResponseSchema, friendInvitationResolvedResponseSchema, acceptFriendInvitationResponseSchema,
} from '@ticktale/protocol';
import type {
  AccountEventDto, LoginRequest, RegisterRequest, UpdateAvatarRequest, UpdateDisplayNameRequest,
  UpdateRecordsVisibilityRequest, UpdateAiSettingsRequest, FriendSearchRequest, SendFriendRequest,
  SendFriendInvitation,
} from '@ticktale/protocol';
import type { CaptchaService } from '../captcha/captcha-service.js';
import { renderCaptchaImage } from '../captcha/captcha-image.js';
import type { RegistrationMode, StorageKind } from '../config/env.js';
import type { FriendInvitationService } from '../application/services/friend-invitations.js';
import { consoleLogger } from '../logger.js';
import type { Logger } from '../logger.js';
import { readJsonBody } from './body.js';
import { handleAdminRoutes } from './admin.js';
import { clearedSessionCookie, readCookie, sessionCookie } from './cookies.js';
import { authenticate, guardRateLimit, guardRateLimitKey, parseBody, pathIdentifier, sendError, sendJson } from './context.js';
import { HttpError } from './errors.js';
import { createRateLimiter } from './rate-limit.js';
import type { RateLimiter } from './rate-limit.js';
import { handleSinglePlayerRoute } from '../single-player/routes.js';
import type { createSinglePlayerService } from '../single-player/service.js';

export interface HttpConfig {
  readonly registrationMode: RegistrationMode;
  readonly storage: StorageKind;
  readonly cookieName: string;
  readonly secureCookies: boolean;
  readonly corsOrigins: readonly string[];
  readonly bodyLimitBytes: number;
  readonly avatarBodyLimitBytes: number;
  readonly authRateLimit: { readonly max: number; readonly windowMs: number };
  readonly friendsRateLimit: { readonly max: number; readonly windowMs: number };
  readonly adminRateLimit: { readonly max: number; readonly windowMs: number };
  readonly aiSettingsRateLimit: { readonly max: number; readonly windowMs: number };
  readonly aiSettingsBodyLimitBytes: number;
}

export interface HttpDependencies extends HttpConfig {
  readonly application?: Application;
  readonly singlePlayer?: ReturnType<typeof createSinglePlayerService>;
  readonly accounts: AccountService;
  readonly sessions: SessionService;
  readonly friends: FriendsService;
  readonly gameStats: GameStatsService;
  readonly administration: AccountAdministrationService;
  readonly invitationCodes: InvitationCodeService;
  readonly aiPresets: AiPresetService;
  readonly aiSettings: AiSettingsService;
  /** 房间运行时未装配时，后台房间接口返回 404。 */
  readonly roomAdministration?: RoomAdministration;
  /** 邀请依附于内存房间；HTTP 宿主没有房间运行时时可以缺省。 */
  readonly invitations?: FriendInvitationService;
  readonly publishAccountEvent?: (event: AccountEvent) => void;
  readonly captcha: CaptchaService;
  readonly logger?: Logger;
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

/** 返回 Node 请求处理器；服务生命周期（listen/close）归宿主。 */
export function createHttpHandler(deps: HttpDependencies): (req: IncomingMessage, res: ServerResponse) => void {
  const limiter = createRateLimiter(deps.authRateLimit);
  const friendsLimiter = createRateLimiter(deps.friendsRateLimit);
  const adminLimiter = createRateLimiter(deps.adminRateLimit);
  const aiSettingsLimiter = createRateLimiter(deps.aiSettingsRateLimit);
  const logger = deps.logger ?? consoleLogger;
  return (req, res) => {
    void handle(req, res, deps, limiter, friendsLimiter, adminLimiter, aiSettingsLimiter, logger).catch((error: unknown) => {
      try {
        fail(res, error, logger);
      } catch {
        res.destroy();
      }
    });
  };
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HttpDependencies,
  limiter: RateLimiter,
  friendsLimiter: RateLimiter,
  adminLimiter: RateLimiter,
  aiSettingsLimiter: RateLimiter,
  logger: Logger,
): Promise<void> {
  setDefaultHeaders(res);
  if (applyCors(req, res, deps.corsOrigins)) return;

  try {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (method !== 'GET' && !sameOrigin(req, deps.corsOrigins)) throw new HttpError(403, 'forbidden', 'origin is not allowed');
    if (await handleSinglePlayerRoute(req, res, path, deps)) return;
    if (method === 'GET' && path === '/api/config') {
      sendJson(res, 200, publicConfigSchema.parse({
        registrationMode: deps.registrationMode,
      }));
      return;
    }

    if (method === 'GET' && path === '/api/health') {
      sendJson(res, 200, { ok: true, storage: deps.storage });
      return;
    }

    // 头像走独立资源：URL 内含内容版本，命中时长期缓存；换图后旧 URL 仍输出当前图，
    // 避免房间里缓存的旧成员投影变成破图。头像只对已登录账号开放，缓存也仅限私有。
    const avatarMatch = /^\/api\/avatars\/([^/]+)\/([0-9a-f]{16})\.(png|jpg|gif|webp)$/.exec(path);
    if (method === 'GET' && avatarMatch) {
      await authenticate(req, deps);
      const accountId = pathIdentifier(avatarMatch[1]!) as AccountId;
      const image = await deps.accounts.getAvatarImage(accountId);
      if (!image) throw new HttpError(404, 'account-not-found', 'avatar not found');
      const current = image.version === avatarMatch[2] && avatarExtension(image.mime) === avatarMatch[3];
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
      return;
    }

    if (method === 'GET' && path === '/api/auth/captcha') {
      guardRateLimit(limiter, req, path);
      const challenge = deps.captcha.issue();
      sendJson(res, 200, captchaChallengeSchema.parse({
        id: challenge.id,
        image: renderCaptchaImage(challenge.code),
        expiresAt: challenge.expiresAt,
      }));
      return;
    }

    if (method === 'POST' && path === '/api/auth/register') {
      guardRateLimit(limiter, req, path);
      const body = await readJsonBody(req, deps.bodyLimitBytes);
      // 关闭注册时仍拒绝未知字段；无邀请码的请求不消耗验证码。
      const hasInvitation = !!body && typeof body === 'object' && !Array.isArray(body) && 'invitationCode' in body;
      if (deps.registrationMode === 'disabled' && !hasInvitation) {
        parseBody(registerRequestSchema.partial(), body);
        throw new HttpError(403, 'registration-disabled', 'registration is disabled');
      }
      const input = parseBody<RegisterRequest>(registerRequestSchema, body);
      if (deps.registrationMode === 'invite' && input.invitationCode === undefined) {
        throw new HttpError(400, 'invitation-required', 'an invitation code is required');
      }
      deps.captcha.consume(input.captchaId, input.captcha);
      const profile = await deps.accounts.register(input);
      sendJson(res, 201, registerResponseSchema.parse(profile));
      return;
    }

    if (method === 'POST' && path === '/api/auth/login') {
      guardRateLimit(limiter, req, path);
      const input = parseBody<LoginRequest>(loginRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
      deps.captcha.consume(input.captchaId, input.captcha);
      const grant = await deps.accounts.login(input);
      res.setHeader('Set-Cookie', sessionCookie(deps.cookieName, grant.token, grant.expiresAt, deps.secureCookies));
      sendJson(res, 200, loginResponseSchema.parse({ profile: grant.profile, expiresAt: grant.expiresAt }));
      return;
    }

    if (method === 'POST' && path === '/api/auth/logout') {
      const token = readCookie(req.headers.cookie, deps.cookieName);
      if (token) await deps.sessions.revoke(token);
      res.setHeader('Set-Cookie', clearedSessionCookie(deps.cookieName, deps.secureCookies));
      sendJson(res, 200, logoutResponseSchema.parse({ ok: true }));
      return;
    }

    if (method === 'GET' && path === '/api/auth/me') {
      const profile = await authenticate(req, deps);
      sendJson(res, 200, currentAccountResponseSchema.parse(profile));
      return;
    }

    const statsMatch = /^\/api\/accounts\/([^/]+)\/stats$/.exec(path);
    if (method === 'GET' && statsMatch) {
      const viewer = await authenticate(req, deps);
      const targetId = pathIdentifier(statsMatch[1]!) as AccountId;
      const target = await deps.accounts.getPublicProfile(targetId);
      if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
      // 统计与对局列表使用同一口径：本人恒可见，其余按可见范围与好友关系判定。
      if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
        throw new HttpError(403, 'forbidden', 'stats are hidden');
      }
      sendJson(res, 200, accountStatsSchema.parse(await deps.gameStats.getStats(target.profile.id)));
      return;
    }

    const gamesMatch = /^\/api\/accounts\/([^/]+)\/games$/.exec(path);
    if (method === 'GET' && gamesMatch) {
      const viewer = await authenticate(req, deps);
      const targetId = pathIdentifier(gamesMatch[1]!) as AccountId;
      const target = await deps.accounts.getPublicProfile(targetId);
      if (!target) throw new HttpError(404, 'account-not-found', 'account not found');
      if (await recordsHiddenFrom(deps.friends, viewer.id, target)) {
        throw new HttpError(403, 'forbidden', 'games are hidden');
      }
      sendJson(res, 200, accountGamesResponseSchema.parse(await deps.gameStats.getHistory(target.profile.id)));
      return;
    }

    const favoriteMatch = /^\/api\/accounts\/me\/games\/([^/]+)\/favorite$/.exec(path);
    if (favoriteMatch && (method === 'PUT' || method === 'DELETE')) {
      const profile = await authenticate(req, deps);
      const gameId = pathIdentifier(favoriteMatch[1]!) as GameId;
      await deps.gameStats.setFavorite(profile.id, gameId, method === 'PUT');
      sendJson(res, 200, gameFavoriteResponseSchema.parse({ ok: true }));
      return;
    }

    if (method === 'PATCH' && path === '/api/accounts/me') {
      const profile = await authenticate(req, deps);
      const input = parseBody<UpdateDisplayNameRequest>(
        updateDisplayNameRequestSchema,
        await readJsonBody(req, deps.bodyLimitBytes),
      );
      const updated = await deps.accounts.updateDisplayName(profile.id, input.displayName);
      sendJson(res, 200, accountProfileSchema.parse(updated));
      return;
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
      return;
    }

    if (method === 'PATCH' && path === '/api/accounts/me/records-visibility') {
      const profile = await authenticate(req, deps);
      const input = parseBody<UpdateRecordsVisibilityRequest>(
        updateRecordsVisibilityRequestSchema,
        await readJsonBody(req, deps.bodyLimitBytes),
      );
      const updated = await deps.accounts.updateRecordsVisibility(profile.id, input.recordsVisibility);
      sendJson(res, 200, accountProfileSchema.parse(updated));
      return;
    }

    if (method === 'GET' && path === '/api/ai-presets') {
      const profile = await authenticate(req, deps);
      guardRateLimitKey(aiSettingsLimiter, `ai-settings:${profile.id}`);
      // 只暴露可选项；归档预设仅供既有账号配置解析，不再出现在选择列表。
      const presets = (await deps.aiPresets.listAvailable())
        .map(({ id, name, baseUrl }) => ({ id, name, baseUrl }));
      sendJson(res, 200, aiPresetListResponseSchema.parse({ presets }));
      return;
    }

    if (path === '/api/accounts/me/ai-settings' && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
      const profile = await authenticate(req, deps);
      // 按账号计数：配置操作只影响本人，避免与登录/好友等按 IP 的桶混用。
      guardRateLimitKey(aiSettingsLimiter, `ai-settings:${profile.id}`);

      if (method === 'GET') {
        sendJson(res, 200, aiSettingsResponseSchema.parse(await deps.aiSettings.get(profile.id)));
        return;
      }

      if (method === 'PUT') {
        const input = parseBody<UpdateAiSettingsRequest>(
          updateAiSettingsRequestSchema,
          await readJsonBody(req, deps.aiSettingsBodyLimitBytes),
        );
        sendJson(res, 200, aiSettingsResponseSchema.parse(await deps.aiSettings.update(profile.id, input.entries)));
        return;
      }

      await deps.aiSettings.clear(profile.id);
      sendJson(res, 200, deleteAiSettingsResponseSchema.parse({ ok: true }));
      return;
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
      return;
    }

    if (path.startsWith('/api/admin/')) {
      const handled = await handleAdminRoutes({
        req, res, method, path, url,
        deps: {
          cookieName: deps.cookieName,
          sessions: deps.sessions,
          accounts: deps.accounts,
          administration: deps.administration,
          invitationCodes: deps.invitationCodes,
          aiPresets: deps.aiPresets,
          roomAdministration: deps.roomAdministration,
          bodyLimitBytes: deps.bodyLimitBytes,
          logger,
        },
        limiter: adminLimiter,
      });
      if (handled) return;
    }

    if (path.startsWith('/api/friends')) {
      const actor = await authenticate(req, deps);
      // 按账号计数：认证路由按 IP 计数，这里更关心单个账号的滥用，也避开反向代理下全员共享一个桶。
      guardRateLimitKey(friendsLimiter, `friends:${actor.id}`);
      const publish = (accountId: string, event: AccountEventDto): void => {
        deps.publishAccountEvent?.({ accountId, event });
      };
      const actorProfile = projectedPublicProfile(actor);

      if (path === '/api/friends/search' && method === 'GET') {
        const query = Object.fromEntries([...url.searchParams].map(([key, value]) => [key, key === 'limit' && /^\d+$/.test(value) ? Number(value) : value]));
        const input = parseBody<FriendSearchRequest>(friendSearchRequestSchema, query);
        const results = await deps.friends.search(actor.id, input.q, input.limit);
        sendJson(res, 200, friendSearchResponseSchema.parse({ results }));
        return;
      }

      if (path === '/api/friends' && method === 'GET') {
        sendJson(res, 200, friendListResponseSchema.parse(await deps.friends.list(actor.id)));
        return;
      }

      if (path === '/api/friends/pending-count' && method === 'GET') {
        const [requests, invitations] = await Promise.all([
          deps.friends.countIncomingRequests(actor.id),
          deps.invitations ? deps.invitations.countIncoming(actor.id) : 0,
        ]);
        sendJson(res, 200, friendPendingCountResponseSchema.parse({ requests, invitations }));
        return;
      }

      if (path === '/api/friends/requests' && method === 'GET') {
        sendJson(res, 200, friendRequestListResponseSchema.parse(await deps.friends.listRequests(actor.id)));
        return;
      }

      if (path === '/api/friends/requests' && method === 'POST') {
        const input = parseBody<SendFriendRequest>(sendFriendRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
        const request = await deps.friends.sendRequest(actor.id, input.accountId as AccountId, input.message);
        publish(request.to.id, { version: PROTOCOL_VERSION, kind: 'event', type: 'friend.requested', payload: { request } });
        sendJson(res, 201, sendFriendRequestResponseSchema.parse({ request }));
        return;
      }

      const requestAction = /^\/api\/friends\/requests\/([^/]+)\/(accept|decline)$/.exec(path);
      if (requestAction && method === 'POST') {
        const requestId = pathIdentifier(requestAction[1]!);
        if (requestAction[2] === 'accept') {
          const friend = await deps.friends.acceptRequest(actor.id, requestId);
          // 每一侧收到的都是“对方”的投影，客户端可直接合并进自己的好友列表。
          publish(friend.profile.id, {
            version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
            payload: { requestId, status: 'accepted', friend: { profile: actorProfile, friendsSince: friend.friendsSince } },
          });
          publish(actor.id, {
            version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
            payload: { requestId, status: 'accepted', friend },
          });
          sendJson(res, 200, acceptFriendResponseSchema.parse({ friend }));
        } else {
          const resolved = await deps.friends.declineRequest(actor.id, requestId);
          publish(resolved.fromId, {
            version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
            payload: { requestId: resolved.requestId, status: 'declined' },
          });
          sendJson(res, 200, friendRequestResolvedResponseSchema.parse({ ok: true }));
        }
        return;
      }

      const requestMatch = /^\/api\/friends\/requests\/([^/]+)$/.exec(path);
      if (requestMatch && method === 'DELETE') {
        const resolved = await deps.friends.cancelRequest(actor.id, pathIdentifier(requestMatch[1]!));
        publish(resolved.toId, {
          version: PROTOCOL_VERSION, kind: 'event', type: 'friend.request-resolved',
          payload: { requestId: resolved.requestId, status: 'cancelled' },
        });
        sendJson(res, 200, friendRequestResolvedResponseSchema.parse({ ok: true }));
        return;
      }

      if (deps.invitations) {
        if (path === '/api/friends/invitations' && method === 'GET') {
          sendJson(res, 200, friendInvitationListResponseSchema.parse(await deps.invitations.list(actor.id)));
          return;
        }
        if (path === '/api/friends/invitations' && method === 'POST') {
          const input = parseBody<SendFriendInvitation>(sendFriendInvitationSchema, await readJsonBody(req, deps.bodyLimitBytes));
          const { invitation, recipientId, created } = await deps.invitations.invite(actor, input.accountId as AccountId);
          // 重复邀请返回原记录；只在新邀请时推送，避免每次点击都弹一次。
          if (created) {
            publish(recipientId, { version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.received', payload: { invitation } });
          }
          sendJson(res, 201, friendInvitationResponseSchema.parse({ invitation }));
          return;
        }
        const invitationAction = /^\/api\/friends\/invitations\/([^/]+)\/(accept|decline)$/.exec(path);
        if (invitationAction && method === 'POST') {
          const invitationId = pathIdentifier(invitationAction[1]!);
          if (invitationAction[2] === 'accept') {
            const joined = await deps.invitations.accept(actor, invitationId);
            publish(joined.inviterId, {
              version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
              payload: { invitationId: joined.invitationId, status: 'accepted' },
            });
            // 入房会作废同一房间的其他邀请；对应邀请人也需要收到撤销事件。
            for (const superseded of joined.superseded) {
              publish(superseded.inviterId, {
                version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
                payload: { invitationId: superseded.invitationId, status: 'cancelled' },
              });
            }
            sendJson(res, 200, acceptFriendInvitationResponseSchema.parse({ room: joined.room }));
          } else {
            const resolved = await deps.invitations.decline(actor, invitationId);
            publish(resolved.inviterId, {
              version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
              payload: { invitationId: resolved.invitationId, status: 'declined' },
            });
            sendJson(res, 200, friendInvitationResolvedResponseSchema.parse({ ok: true }));
          }
          return;
        }
        const invitationMatch = /^\/api\/friends\/invitations\/([^/]+)$/.exec(path);
        if (invitationMatch && method === 'DELETE') {
          const resolved = await deps.invitations.cancel(actor, pathIdentifier(invitationMatch[1]!));
          publish(resolved.inviteeId, {
            version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
            payload: { invitationId: resolved.invitationId, status: 'cancelled' },
          });
          sendJson(res, 200, friendInvitationResolvedResponseSchema.parse({ ok: true }));
          return;
        }
      }

      const friendMatch = /^\/api\/friends\/([^/]+)$/.exec(path);
      if (friendMatch && method === 'DELETE') {
        const friendId = pathIdentifier(friendMatch[1]!);
        // 集合子路径不能被当作账号 id：否则 DELETE /api/friends/invitations 会被误判成删好友。
        if (FRIEND_SUBROUTES.has(friendId)) throw new HttpError(404, 'invalid-request', 'not found');
        const targetId = friendId as AccountId;
        await deps.friends.removeFriend(actor.id, targetId);
        // 关系解除后待处理邀请立即失效，不能靠 TTL 继续给予免密钥入房能力。
        for (const invitation of deps.invitations?.cancelBetween(actor.id, targetId) ?? []) {
          publish(invitation.fromId === actor.id ? invitation.toId : invitation.fromId, {
            version: PROTOCOL_VERSION, kind: 'event', type: 'invitation.resolved',
            payload: { invitationId: invitation.invitationId, status: 'cancelled' },
          });
        }
        publish(targetId, { version: PROTOCOL_VERSION, kind: 'event', type: 'friend.removed', payload: { accountId: actor.id } });
        sendJson(res, 200, removeFriendResponseSchema.parse({ ok: true }));
        return;
      }
    }

    if (deps.application && path.startsWith('/api/rooms')) {
      const profile = accountProfileSchema.parse(await authenticate(req, deps));
      const envelope = { version: PROTOCOL_VERSION, kind: 'request' as const, requestId: randomUUID() };
      if (path === '/api/rooms/mine' && method === 'GET') {
        const result = await deps.application.request(profile, { ...envelope, type: 'room.mine', payload: {} });
        sendJson(res, 200, activeRoomResponseSchema.parse(result)); return;
      }
      if (path === '/api/rooms' && method === 'POST') {
        const payload = parseBody(createRoomRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
        sendJson(res, 201, roomViewSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.create', payload }))); return;
      }
      if (path === '/api/rooms' && method === 'GET') {
        const query = Object.fromEntries([...url.searchParams].map(([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : value]));
        const payload = parseBody(listRoomsRequestSchema, query);
        sendJson(res, 200, listRoomsResponseSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.list', payload }))); return;
      }
      const match = /^\/api\/rooms\/([^/]+)(\/join)?$/.exec(path);
      if (match && method === 'POST' && match[2]) {
        const body = await readJsonBody(req, deps.bodyLimitBytes);
        if (!body || typeof body !== 'object' || Array.isArray(body) || 'roomId' in body) throw new HttpError(400, 'invalid-request', 'invalid join body');
        const payload = parseBody(joinRoomRequestSchema, { ...body, roomId: decodeURIComponent(match[1]!) });
        sendJson(res, 200, roomViewSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.join', payload }))); return;
      }
      if (match && method === 'GET' && !match[2]) {
        const payload = parseBody(roomRequestSchema, { roomId: decodeURIComponent(match[1]!) });
        sendJson(res, 200, roomViewSchema.parse(await deps.application.request(profile, { ...envelope, type: 'room.get', payload }))); return;
      }
    }
    sendError(res, 404, 'invalid-request', 'not found');
  } catch (error) {
    fail(res, error, logger);
  }
}

/** 好友集合下的固定子路径，保留给各自的路由，不能解析成账号 id。 */
const FRIEND_SUBROUTES = new Set(['search', 'requests', 'invitations']);

function fail(res: ServerResponse, error: unknown, logger: Logger): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const safe = publicError(error);
  const status = error instanceof HttpError ? error.status
    : safe.code === 'ai-settings-unavailable' ? 503
    : safe.code === 'ai-settings-unreadable' ? 409
    : ['unauthenticated', 'invalid-credentials', 'account-unavailable', 'session-replaced'].includes(safe.code) ? 401
    : ['forbidden', 'not-member', 'banned', 'registration-disabled'].includes(safe.code) ? 403
    : ['room-not-found', 'account-not-found', 'friend-request-not-found', 'invitation-not-found', 'game-record-not-found', 'ai-preset-not-found'].includes(safe.code) ? 404
    : ['rate-limited', 'join-cooldown'].includes(safe.code) ? 429
    : ['username-taken', 'email-taken', 'version-conflict', 'game-busy', 'active-room',
      'already-friends', 'not-friends', 'friend-limit-reached', 'friend-request-exists',
      'friend-request-limit-reached', 'no-active-room', 'invitation-limit-reached',
      'invitation-not-available', 'favorite-limit-reached', 'ai-preset-limit-reached'].includes(safe.code) ? 409
    : safe.code === 'internal-error' ? 500 : 400;
  if (safe.retryAfterMs !== undefined) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(safe.retryAfterMs / 1000))));
  // 主密钥缺失是部署状态，启动时已告警；按请求重复记 error 会淹没真实故障。
  if (status >= 500 && safe.code !== 'ai-settings-unavailable') logger.error('request failed', error);
  sendJson(res, status, { error: safe });
}

function setDefaultHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

/** If-None-Match 是逗号分隔列表，可带 W/ 弱前缀；头像只按内容版本做弱比较。 */
function matchesEtag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((candidate) => {
    const value = candidate.trim();
    return value === '*' || value.replace(/^W\//, '') === etag;
  });
}

/** 允许列表精确匹配 Origin；预检直接结束，不进入路由与鉴权。 */
function applyCors(req: IncomingMessage, res: ServerResponse, origins: readonly string[]): boolean {
  const origin = req.headers.origin;
  const allowedOrigin = typeof origin === 'string' && origins.includes(origin) ? origin : undefined;
  if (origins.length > 0) res.setHeader('Vary', 'Origin');
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method !== 'OPTIONS') return false;
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.writeHead(204);
  res.end();
  return true;
}
