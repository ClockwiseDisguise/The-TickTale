import type { IncomingMessage, ServerResponse } from 'node:http';
import { AccountError } from '@ticktale/accounts';
import type { AccountProfile, AccountService, SessionService } from '@ticktale/accounts';
import {
  accountProfileSchema, captchaChallengeSchema, currentAccountResponseSchema, loginRequestSchema,
  loginResponseSchema, logoutResponseSchema, registerRequestSchema, registerResponseSchema,
  updateAvatarRequestSchema, updateDisplayNameRequestSchema,
} from '@ticktale/protocol';
import type {
  ApiErrorCode, LoginRequest, RegisterRequest, UpdateAvatarRequest, UpdateDisplayNameRequest,
} from '@ticktale/protocol';
import { CaptchaError } from './captcha/captcha-service.js';
import type { CaptchaService } from './captcha/captcha-service.js';
import { renderCaptchaImage } from './captcha/captcha-image.js';
import type { StorageKind } from './config/env.js';
import { consoleLogger } from './logger.js';
import type { Logger } from './logger.js';
import { readJsonBody } from './http/body.js';
import { clearedSessionCookie, readCookie, sessionCookie } from './http/cookies.js';
import { HttpError } from './http/errors.js';
import { createRateLimiter } from './http/rate-limit.js';
import type { RateLimiter } from './http/rate-limit.js';

export interface AppConfig {
  readonly storage: StorageKind;
  readonly cookieName: string;
  readonly secureCookies: boolean;
  readonly corsOrigins: readonly string[];
  readonly bodyLimitBytes: number;
  readonly avatarBodyLimitBytes: number;
  readonly authRateLimit: { readonly max: number; readonly windowMs: number };
}

export interface AppDependencies extends AppConfig {
  readonly accounts: AccountService;
  readonly sessions: SessionService;
  readonly captcha: CaptchaService;
  readonly logger?: Logger;
}

/** 返回 Node 请求处理器；服务生命周期（listen/close）归宿主。 */
export function createApp(deps: AppDependencies): (req: IncomingMessage, res: ServerResponse) => void {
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
  deps: AppDependencies,
  limiter: RateLimiter,
  logger: Logger,
): Promise<void> {
  setDefaultHeaders(res);
  if (applyCors(req, res, deps.corsOrigins)) return;

  try {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;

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

    sendError(res, 404, 'invalid-request', 'not found');
  } catch (error) {
    fail(res, error, logger);
  }
}

async function authenticate(req: IncomingMessage, deps: AppDependencies): Promise<AccountProfile> {
  const token = readCookie(req.headers.cookie, deps.cookieName);
  if (!token) throw new HttpError(401, 'unauthenticated', 'authentication required');
  const profile = await deps.sessions.resolve(token);
  if (!profile) throw new HttpError(401, 'unauthenticated', 'authentication required');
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
  if (error instanceof HttpError) {
    if (error.retryAfterMs !== undefined) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
    }
    sendError(res, error.status, error.code, error.message);
    return;
  }
  if (error instanceof CaptchaError) {
    sendError(res, 400, error.code, error.message);
    return;
  }
  if (error instanceof AccountError) {
    const mapped = mapAccountError(error);
    if (mapped.status >= 500) logger.error('account request failed', error);
    sendError(res, mapped.status, mapped.code, mapped.message);
    return;
  }
  logger.error('unhandled request error', error);
  sendError(res, 500, 'internal-error', 'internal server error');
}

function mapAccountError(error: AccountError): HttpError {
  switch (error.code) {
    case 'invalid-username':
      return new HttpError(400, 'invalid-username', 'invalid username');
    case 'invalid-email':
      return new HttpError(400, 'invalid-email', 'invalid email');
    case 'invalid-display-name':
      return new HttpError(400, 'invalid-display-name', 'invalid display name');
    case 'invalid-avatar':
      return new HttpError(400, 'invalid-avatar', 'invalid avatar image');
    case 'invalid-password':
      return new HttpError(400, 'invalid-password', 'invalid password');
    case 'username-taken':
      return new HttpError(409, 'username-taken', 'username is already taken');
    case 'email-taken':
      return new HttpError(409, 'email-taken', 'email is already registered');
    case 'invalid-credentials':
      return new HttpError(401, 'invalid-credentials', 'invalid credentials');
    case 'account-unavailable':
      return new HttpError(401, 'account-unavailable', 'account is unavailable');
    case 'session-conflict':
    case 'invalid-configuration':
      return new HttpError(500, 'internal-error', 'internal server error');
  }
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
