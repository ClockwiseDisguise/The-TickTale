import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { publicError, sameOrigin, type Application } from '@ticktale/communication';
import type { AccountProfile, AccountService, SessionService } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import {
  PROTOCOL_VERSION, activeRoomResponseSchema, publicConfigSchema, createRoomRequestSchema, joinRoomRequestSchema, roomRequestSchema, roomViewSchema, listRoomsResponseSchema, listRoomsRequestSchema,
  accountProfileSchema, captchaChallengeSchema, currentAccountResponseSchema, loginRequestSchema,
  loginResponseSchema, logoutResponseSchema, registerRequestSchema, registerResponseSchema,
  publicAccountProfileResponseSchema, updateAvatarRequestSchema, updateDisplayNameRequestSchema,
  updateProfileHiddenRequestSchema,
} from '@ticktale/protocol';
import type {
  ApiErrorCode, LoginRequest, RegisterRequest, UpdateAvatarRequest, UpdateDisplayNameRequest,
  UpdateProfileHiddenRequest,
} from '@ticktale/protocol';
import type { CaptchaService } from '../captcha/captcha-service.js';
import { renderCaptchaImage } from '../captcha/captcha-image.js';
import type { StorageKind } from '../config/env.js';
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
}

export interface HttpDependencies extends HttpConfig {
  readonly application?: Application;
  readonly accounts: AccountService;
  readonly sessions: SessionService;
  readonly captcha: CaptchaService;
  readonly logger?: Logger;
}

/** 返回 Node 请求处理器；服务生命周期（listen/close）归宿主。 */
export function createHttpHandler(deps: HttpDependencies): (req: IncomingMessage, res: ServerResponse) => void {
  const limiter = createRateLimiter(deps.authRateLimit);
  const logger = deps.logger ?? consoleLogger;
  return (req, res) => {
    void handle(req, res, deps, limiter, logger).catch((error: unknown) => {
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
      const targetId = decodeURIComponent(publicProfileMatch[1]!) as AccountId;
      const profile = await deps.accounts.getPublicProfile(targetId);
      sendJson(res, 200, publicAccountProfileResponseSchema.parse(
        profile ? { visible: true, profile } : { visible: false },
      ));
      return;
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

function guardRateLimit(limiter: RateLimiter, req: IncomingMessage, path: string): void {
  const ip = req.socket.remoteAddress ?? 'unknown';
  const result = limiter.consume(`${ip}:${path}`);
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
    : safe.code === 'room-not-found' ? 404
    : ['rate-limited', 'join-cooldown'].includes(safe.code) ? 429
    : ['username-taken', 'email-taken', 'version-conflict', 'active-room'].includes(safe.code) ? 409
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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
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
