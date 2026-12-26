import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AccountProfile, SessionService } from '@ticktale/accounts';
import { identifierSchema } from '@ticktale/protocol';
import type { ApiErrorCode } from '@ticktale/protocol';
import { readCookie } from './cookies.js';
import { HttpError } from './errors.js';
import type { RateLimiter } from './rate-limit.js';
import type { RoomGuests } from '../../application/rooms/guest-sessions.js';

export interface RouteRequest {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly method: string;
  readonly path: string;
  readonly url: URL;
}

export interface SessionAuthDeps {
  readonly cookieName: string;
  readonly sessions: SessionService;
}

export async function authenticate(req: IncomingMessage, deps: SessionAuthDeps): Promise<AccountProfile> {
  const token = readCookie(req.headers.cookie, deps.cookieName);
  if (!token) throw new HttpError(401, 'unauthenticated', 'authentication required');
  const profile = await deps.sessions.resolve(token);
  if (!profile) throw new HttpError(401, await deps.sessions.wasReplaced(token) ? 'session-replaced' : 'unauthenticated', 'authentication required');
  return profile;
}

/** 只有联机和本人会话接口识别游客。过期的账号会话不能静默降级。 */
export async function authenticateRoom(req: IncomingMessage, deps: SessionAuthDeps & { roomGuests?: RoomGuests }) {
  if (!readCookie(req.headers.cookie, deps.cookieName)) {
    const guest = deps.roomGuests?.resolve(req.headers.cookie);
    if (guest) return guest;
  }
  return authenticate(req, deps);
}

export async function requireAdmin(req: IncomingMessage, deps: SessionAuthDeps): Promise<AccountProfile> {
  const profile = await authenticate(req, deps);
  if (profile.role !== 'admin') throw new HttpError(403, 'forbidden', 'administrator role required');
  return profile;
}

/** 路径段只接受协议 id 形状；不合法按 400 处理，不能落到领域查询里。 */
export function pathIdentifier(segment: string): string {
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

export function guardRateLimit(limiter: RateLimiter, req: IncomingMessage, path: string): void {
  const ip = req.socket.remoteAddress ?? 'unknown';
  guardRateLimitKey(limiter, `${ip}:${path}`);
}

/** 默认抛通用的 rate-limited；准入限流等专用额度由调用方指定自己的错误码。 */
export function guardRateLimitKey(limiter: RateLimiter, key: string, code: ApiErrorCode = 'rate-limited'): void {
  const result = limiter.consume(key);
  if (!result.allowed) {
    throw new HttpError(429, code, 'too many requests', result.retryAfterMs);
  }
}

export interface RequestSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export function parseBody<T>(schema: RequestSchema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, 'invalid-request', 'invalid request body');
  return result.data;
}

export function sendError(res: ServerResponse, status: number, code: ApiErrorCode, message: string): void {
  sendJson(res, status, { error: { code, message } });
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}
