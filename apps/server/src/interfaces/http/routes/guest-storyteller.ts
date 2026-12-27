import { guestStoryOpenSchema, simulationOperationSchema, simulationResponseSchema } from '@ticktale/protocol';
import { SinglePlayerError } from '../../../application/simulator/error.js';
import { guestTtlSeconds } from '../../../application/simulator/guest-storyteller.js';
import { readJsonBody } from '../body.js';
import { guardRateLimit, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { readCookie } from '../cookies.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import { createRateLimiter } from '../rate-limit.js';

const storyPath = '/api/guest-storyteller';
const manualPath = '/api/guest-simulation';

export function createGuestRoutes(deps: HttpDependencies) {
  const creation = createRateLimiter({ max: 30, windowMs: 60_000 });
  const operations = createRateLimiter({ max: 180, windowMs: 60_000 });
  return async function handleGuest({ req, res, method, path }: RouteRequest) {
    const guests = deps.guestStorytellers;
    const manual = path === manualPath || path.startsWith(manualPath + '/');
    const base = manual ? manualPath : storyPath;
    const mode = manual ? 'manual' : 'live-storytelling';
    if (!guests || (path !== base && !path.startsWith(base + '/'))) return false;
    if (method !== 'POST') throw new HttpError(405, 'invalid-request', '仅支持 POST');
    const name = deps.cookieName + (manual ? '_simulation' : '_guest');
    const flags = `Path=${base}; HttpOnly; SameSite=Strict${deps.secureCookies ? '; Secure' : ''}`;
    const cookie = readCookie(req.headers.cookie, name) ?? '';
    const renew = (token: string) => res.setHeader('Set-Cookie', `${name}=${token}; Max-Age=${guestTtlSeconds}; ${flags}`);
    const body = await readJsonBody(req, deps.bodyLimitBytes);
    try {
      if (path === base) {
        const { mode: requested, hadProgress } = parseBody(guestStoryOpenSchema, body);
        if (requested !== mode) throw new HttpError(403, 'forbidden', '对局模式与入口不符');
        if (cookie) guardRateLimitKey(operations, cookie);
        const { token, response } = await guests.open(cookie, () => guardRateLimit(creation, req, base), hadProgress, mode);
        renew(token);
        sendJson(res, 200, simulationResponseSchema.parse(response));
      } else {
        const parts = path.slice(base.length + 1).split('/');
        const id = pathIdentifier(parts[0]!);
        guardRateLimitKey(operations, cookie);
        if (parts.length === 2 && (parts[1] === 'end' || parts[1] === 'keep')) {
          const keep = parts[1] === 'keep';
          await guests.leave(cookie, id, keep, mode);
          if (keep) renew(cookie);
          else res.setHeader('Set-Cookie', `${name}=; Max-Age=0; ${flags}`);
          sendJson(res, 200, { ok: true });
        } else if (parts.length === 1) {
          const operation = parseBody(simulationOperationSchema, body);
          const { response, renew: shouldRenew } = await guests.operate(cookie, id, operation, mode);
          if (shouldRenew) renew(cookie);
          sendJson(res, 200, simulationResponseSchema.parse(response));
        } else throw new HttpError(404, 'invalid-request', '未知的游客操作');
      }
    } catch (error) {
      if (!(error instanceof SinglePlayerError)) throw error;
      throw new HttpError(error.status, error.code, error.status === 404 ? '游客对局已结束，请重新进入。' : error.message);
    }
    return true;
  };
}
