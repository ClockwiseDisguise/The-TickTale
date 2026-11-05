import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AccountId } from '@ticktale/core';
import type { AccountService, SessionService } from '@ticktale/accounts';
import { publicError, sameOrigin, type LiveApplication } from '@ticktale/communication';
import {
  liveAccountProfileSchema as accountProfileSchema, liveCreateRoomRequestSchema as createRoomRequestSchema, liveListRoomsResponseSchema as listRoomsResponseSchema, liveLoginRequestSchema as loginRequestSchema, liveLoginResponseSchema as loginResponseSchema,
  logoutResponseSchema, liveRegisterRequestSchema as registerRequestSchema, liveRegisterResponseSchema as registerResponseSchema, liveRoomRequestSchema as roomRequestSchema, liveRoomViewSchema as roomViewSchema, PROTOCOL_VERSION,
  liveUpdateAvatarRequestSchema as updateAvatarRequestSchema, liveUpdateDisplayNameRequestSchema as updateDisplayNameRequestSchema,
  type LiveAccountProfileDto as AccountProfileDto,
} from '@ticktale/protocol';
import { randomUUID } from 'node:crypto';
import { expiredSessionCookie, readSessionCookie, sessionCookie } from './cookies.js';
import { liveProfile } from './live-profile.js';

/** 演示期间临时关闭注册；注册实现保留，恢复时改为 true。 */
const REGISTRATION_OPEN = false;
const BODY_LIMIT_BYTES = 16 * 1024;
const AVATAR_BODY_LIMIT_BYTES = 3 * 1024 * 1024;
interface Schema<T> { parse(value: unknown): T }
export interface HttpOptions { readonly secureCookies?: boolean; readonly allowedOrigins?: readonly string[] }

export function createHttpHandler(app: LiveApplication, accounts: AccountService, sessions: SessionService, options: HttpOptions = {}) {
  const attempts = new Map<string, { start: number; count: number }>();
  const authLimit = (request: IncomingMessage) => {
    const now = Date.now();
    for (const [key, value] of attempts) if (now - value.start >= 5 * 60_000) attempts.delete(key);
    const key = request.socket.remoteAddress ?? 'unknown';
    const attempt = attempts.get(key) ?? { start: now, count: 0 };
    attempts.set(key, attempt);
    if (++attempt.count > 60) throw { code: 'rate-limited' };
  };
  const actor = async (request: IncomingMessage): Promise<AccountProfileDto> => {
    const profile = await app.resolveSession(request.headers.cookie);
    if (profile) return profile;
    const token = readSessionCookie(request.headers.cookie);
    throw { code: token && sessions.wasReplaced(token) ? 'session-replaced' : 'unauthenticated' };
  };
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const method = request.method ?? 'GET';
      if (method !== 'GET' && !sameOrigin(request, options.allowedOrigins)) throw { code: 'forbidden' };
      if (method === 'GET' && url.pathname === '/api/health') { json(response, 200, { ok: true }); return; }
      if (method === 'POST' && url.pathname === '/api/auth/register') {
        if (!REGISTRATION_OPEN) { json(response, 403, { error: { code: 'forbidden', message: '注册已关闭，请使用预置演示账号登录' } }); return; }
        authLimit(request);
        const input = await parseBody(request, registerRequestSchema);
        json(response, 201, registerResponseSchema.parse(liveProfile(await accounts.register(input)))); return;
      }
      if (method === 'POST' && url.pathname === '/api/auth/login') {
        authLimit(request);
        const input = await parseBody(request, loginRequestSchema);
        const grant = await accounts.login(input);
        response.setHeader('Set-Cookie', sessionCookie(grant.token, grant.expiresAt, options.secureCookies ?? false));
        json(response, 200, loginResponseSchema.parse({ profile: liveProfile(grant.profile), expiresAt: grant.expiresAt })); return;
      }
      if (method === 'GET' && url.pathname === '/api/auth/me') {
        json(response, 200, accountProfileSchema.parse(await actor(request))); return;
      }
      if (method === 'PATCH' && url.pathname === '/api/accounts/me') {
        const profile = await actor(request);
        const payload = await parseBody(request, updateDisplayNameRequestSchema);
        const updated = await accounts.updateDisplayName(profile.id as AccountId, payload.displayName);
        json(response, 200, accountProfileSchema.parse(liveProfile(updated))); return;
      }
      if (method === 'POST' && url.pathname === '/api/accounts/me/avatar') {
        const profile = await actor(request);
        const payload = await parseBody(request, updateAvatarRequestSchema, AVATAR_BODY_LIMIT_BYTES);
        const updated = await accounts.updateAvatar(profile.id as AccountId, payload.avatar);
        json(response, 200, accountProfileSchema.parse(liveProfile(updated))); return;
      }
      if (method === 'POST' && url.pathname === '/api/auth/logout') {
        await emptyBody(request);
        const token = readSessionCookie(request.headers.cookie);
        if (token) await sessions.revoke(token);
        response.setHeader('Set-Cookie', expiredSessionCookie(options.secureCookies ?? false));
        json(response, 200, logoutResponseSchema.parse({ ok: true })); return;
      }
      if (method === 'POST' && url.pathname === '/api/rooms') {
        const profile = await actor(request);
        const payload = await parseBody(request, createRoomRequestSchema);
        const result = await app.request(profile, { version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: 'room.create', payload });
        json(response, 201, roomViewSchema.parse(result)); return;
      }
      if (method === 'GET' && url.pathname === '/api/rooms') {
        if (url.search) throw { code: 'invalid-request' };
        const result = await app.request(await actor(request), { version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: 'room.list', payload: {} });
        json(response, 200, listRoomsResponseSchema.parse(result)); return;
      }
      const match = /^\/api\/rooms\/([^/]+)(\/join)?$/.exec(url.pathname);
      if (match && ((method === 'GET' && !match[2]) || (method === 'POST' && match[2]))) {
        const payload = parseInput(roomRequestSchema, { roomId: decodeURIComponent(match[1]!) });
        const profile = await actor(request);
        if (method === 'POST') await emptyBody(request);
        const result = await app.request(profile, { version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: method === 'POST' ? 'room.join' : 'room.get', payload });
        json(response, 200, roomViewSchema.parse(result)); return;
      }
      json(response, 404, { error: { code: 'invalid-request', message: '接口不存在' } });
    } catch (error) {
      const safe = publicError(error);
      const status = safe.code === 'unauthenticated' || safe.code === 'invalid-credentials' || safe.code === 'session-replaced' ? 401
        : safe.code === 'forbidden' || safe.code === 'not-member' || safe.code === 'banned' ? 403
        : safe.code === 'room-not-found' ? 404 : safe.code === 'rate-limited' ? 429
        : safe.code === 'internal-error' ? 500 : safe.code === 'username-taken' ? 409
        : error && typeof error === 'object' && 'status' in error && error.status === 413 ? 413 : 400;
      json(response, status, { error: safe });
    }
  };
}

function json(response: ServerResponse, status: number, value: unknown): void {
  if (response.headersSent) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}
function parseInput<T>(schema: Schema<T>, input: unknown): T {
  try { return schema.parse(input); } catch { throw { code: 'invalid-request' }; }
}
async function parseBody<T>(request: IncomingMessage, schema: Schema<T>, limit = BODY_LIMIT_BYTES): Promise<T> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) throw { code: 'invalid-request' };
  return parseInput(schema, await readBody(request, limit));
}
async function emptyBody(request: IncomingMessage): Promise<void> {
  const input = await readBody(request, BODY_LIMIT_BYTES);
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length)) throw { code: 'invalid-request' };
}
function readBody(request: IncomingMessage, limit: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks: Buffer[] = [];
    let rejected = false;
    request.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > limit) {
        if (!rejected) { rejected = true; chunks.length = 0; reject({ code: 'invalid-request', status: 413 }); }
      } else if (!rejected) chunks.push(chunk);
    });
    request.on('end', () => {
      if (rejected) return;
      if (!length) { resolve(undefined); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject({ code: 'invalid-request' }); }
    });
    request.on('error', () => reject({ code: 'invalid-request' }));
  });
}
