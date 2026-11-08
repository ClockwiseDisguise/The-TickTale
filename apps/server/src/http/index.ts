import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { publicError, sameOrigin, type AccountEvent, type Application } from '@ticktale/communication';
import type { AccountProfile, AccountService, FriendsService, SessionService } from '@ticktale/accounts';
import { publicAccountProfile } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import {
  PROTOCOL_VERSION, activeRoomResponseSchema, publicConfigSchema, createRoomRequestSchema, joinRoomRequestSchema, roomRequestSchema, roomViewSchema, listRoomsResponseSchema, listRoomsRequestSchema,
  accountProfileSchema, captchaChallengeSchema, currentAccountResponseSchema, loginRequestSchema,
  loginResponseSchema, logoutResponseSchema, registerRequestSchema, registerResponseSchema,
  publicAccountProfileResponseSchema, updateAvatarRequestSchema, updateDisplayNameRequestSchema,
  updateProfileHiddenRequestSchema, identifierSchema,
  friendSearchRequestSchema, friendSearchResponseSchema, friendListResponseSchema, friendRequestListResponseSchema,
  friendRequestCountResponseSchema,
  sendFriendRequestSchema, sendFriendRequestResponseSchema, acceptFriendResponseSchema, friendRequestResolvedResponseSchema,
  removeFriendResponseSchema, sendFriendInvitationSchema, friendInvitationResponseSchema, friendInvitationListResponseSchema,
  friendInvitationResolvedResponseSchema, acceptFriendInvitationResponseSchema,
} from '@ticktale/protocol';
import type {
  AccountEventDto, ApiErrorCode, LoginRequest, RegisterRequest, UpdateAvatarRequest, UpdateDisplayNameRequest,
  UpdateProfileHiddenRequest, FriendSearchRequest, SendFriendRequest, SendFriendInvitation,
} from '@ticktale/protocol';
import type { CaptchaService } from '../captcha/captcha-service.js';
import { renderCaptchaImage } from '../captcha/captcha-image.js';
import type { StorageKind } from '../config/env.js';
import type { FriendInvitationService } from '../application/services/friend-invitations.js';
import { consoleLogger } from '../logger.js';
import type { Logger } from '../logger.js';
import { readJsonBody } from './body.js';
import { clearedSessionCookie, readCookie, sessionCookie } from './cookies.js';
import { HttpError } from './errors.js';
import { createRateLimiter } from './rate-limit.js';
import type { RateLimiter } from './rate-limit.js';

export interface HttpConfig {
  readonly registrationEnabled: boolean;
  readonly storage: StorageKind;
  readonly cookieName: string;
  readonly secureCookies: boolean;
  readonly corsOrigins: readonly string[];
  readonly bodyLimitBytes: number;
  readonly avatarBodyLimitBytes: number;
  readonly authRateLimit: { readonly max: number; readonly windowMs: number };
  readonly friendsRateLimit: { readonly max: number; readonly windowMs: number };
}

export interface HttpDependencies extends HttpConfig {
  readonly application?: Application;
  readonly accounts: AccountService;
  readonly sessions: SessionService;
  readonly friends: FriendsService;
  /** 邀请依附于内存房间；HTTP 宿主没有房间运行时时可以缺省。 */
  readonly invitations?: FriendInvitationService;
  readonly publishAccountEvent?: (event: AccountEvent) => void;
  readonly captcha: CaptchaService;
  readonly logger?: Logger;
}

/** 返回 Node 请求处理器；服务生命周期（listen/close）归宿主。 */
export function createHttpHandler(deps: HttpDependencies): (req: IncomingMessage, res: ServerResponse) => void {
  const limiter = createRateLimiter(deps.authRateLimit);
  const friendsLimiter = createRateLimiter(deps.friendsRateLimit);
  const logger = deps.logger ?? consoleLogger;
  return (req, res) => {
    void handle(req, res, deps, limiter, friendsLimiter, logger).catch((error: unknown) => {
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
  logger: Logger,
): Promise<void> {
  setDefaultHeaders(res);
  if (applyCors(req, res, deps.corsOrigins)) return;

  try {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (method !== 'GET' && !sameOrigin(req, deps.corsOrigins)) throw new HttpError(403, 'forbidden', 'origin is not allowed');
    if (method === 'GET' && path === '/api/config') { sendJson(res, 200, publicConfigSchema.parse({ registrationEnabled: deps.registrationEnabled })); return; }

    if (method === 'GET' && path === '/api/health') {
      sendJson(res, 200, { ok: true, storage: deps.storage });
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
      if (!deps.registrationEnabled) throw new HttpError(403, 'registration-disabled', 'registration is disabled');
      guardRateLimit(limiter, req, path);
      const input = parseBody<RegisterRequest>(registerRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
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

    if (method === 'PATCH' && path === '/api/accounts/me/profile-visibility') {
      const profile = await authenticate(req, deps);
      const input = parseBody<UpdateProfileHiddenRequest>(
        updateProfileHiddenRequestSchema,
        await readJsonBody(req, deps.bodyLimitBytes),
      );
      const updated = await deps.accounts.updateProfileHidden(profile.id, input.profileHidden);
      sendJson(res, 200, accountProfileSchema.parse(updated));
      return;
    }

    const publicProfileMatch = /^\/api\/accounts\/([^/]+)\/profile$/.exec(path);
    if (publicProfileMatch && method === 'GET') {
      await authenticate(req, deps);
      const targetId = pathIdentifier(publicProfileMatch[1]!) as AccountId;
      const profile = await deps.accounts.getPublicProfile(targetId);
      sendJson(res, 200, publicAccountProfileResponseSchema.parse(
        profile ? { visible: true, profile: profile.profile, recordsHidden: profile.recordsHidden } : { visible: false },
      ));
      return;
    }

    if (path.startsWith('/api/friends')) {
      const actor = await authenticate(req, deps);
      // 按账号计数：认证路由按 IP 计数，这里更关心单个账号的滥用，也避开反向代理下全员共享一个桶。
      guardRateLimitKey(friendsLimiter, `friends:${actor.id}`);
      const publish = (accountId: string, event: AccountEventDto): void => {
        deps.publishAccountEvent?.({ accountId, event });
      };
      const actorProfile = publicAccountProfile(actor);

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

      if (path === '/api/friends/requests/count' && method === 'GET') {
        sendJson(res, 200, friendRequestCountResponseSchema.parse({
          incoming: await deps.friends.countIncomingRequests(actor.id),
        }));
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

async function authenticate(req: IncomingMessage, deps: HttpDependencies): Promise<AccountProfile> {
  const token = readCookie(req.headers.cookie, deps.cookieName);
  if (!token) throw new HttpError(401, 'unauthenticated', 'authentication required');
  const profile = await deps.sessions.resolve(token);
  if (!profile) throw new HttpError(401, deps.sessions.wasReplaced(token) ? 'session-replaced' : 'unauthenticated', 'authentication required');
  return profile;
}

/** 好友集合下的固定子路径，保留给各自的路由，不能解析成账号 id。 */
const FRIEND_SUBROUTES = new Set(['search', 'requests', 'invitations']);

/** 路径段只接受协议 id 形状；不合法按 400 处理，不能落到领域查询里。 */
function pathIdentifier(segment: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // 非法百分号编码是请求错误，不能冒泡成 500 与 error 日志。
    throw new HttpError(400, 'invalid-request', 'invalid identifier');
  }
  const parsed = identifierSchema.safeParse(decoded);
  if (!parsed.success) throw new HttpError(400, 'invalid-request', 'invalid identifier');
  return parsed.data;
}

function guardRateLimit(limiter: RateLimiter, req: IncomingMessage, path: string): void {
  const ip = req.socket.remoteAddress ?? 'unknown';
  guardRateLimitKey(limiter, `${ip}:${path}`);
}

function guardRateLimitKey(limiter: RateLimiter, key: string): void {
  const result = limiter.consume(key);
  if (!result.allowed) {
    throw new HttpError(429, 'rate-limited', 'too many requests', result.retryAfterMs);
  }
}

interface RequestSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

function parseBody<T>(schema: RequestSchema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, 'invalid-request', 'invalid request body');
  return result.data;
}

function fail(res: ServerResponse, error: unknown, logger: Logger): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const safe = publicError(error);
  const status = error instanceof HttpError ? error.status
    : ['unauthenticated', 'invalid-credentials', 'account-unavailable', 'session-replaced'].includes(safe.code) ? 401
    : ['forbidden', 'not-member', 'banned', 'registration-disabled'].includes(safe.code) ? 403
    : ['room-not-found', 'account-not-found', 'friend-request-not-found', 'invitation-not-found'].includes(safe.code) ? 404
    : ['rate-limited', 'join-cooldown'].includes(safe.code) ? 429
    : ['username-taken', 'email-taken', 'version-conflict', 'active-room',
      'already-friends', 'not-friends', 'friend-limit-reached', 'friend-request-exists',
      'friend-request-limit-reached', 'no-active-room', 'invitation-limit-reached',
      'invitation-not-available'].includes(safe.code) ? 409
    : safe.code === 'internal-error' ? 500 : 400;
  if (safe.retryAfterMs !== undefined) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(safe.retryAfterMs / 1000))));
  if (status >= 500) logger.error('request failed', error);
  sendJson(res, status, { error: safe });
}

function setDefaultHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.writeHead(204);
  res.end();
  return true;
}

function sendError(res: ServerResponse, status: number, code: ApiErrorCode, message: string): void {
  sendJson(res, status, { error: { code, message } });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}
