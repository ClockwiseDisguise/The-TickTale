import { simulationCreateSchema, simulationOperationSchema, simulationResponseSchema } from '@ticktale/protocol';
import { SinglePlayerError } from '../../../application/simulator/error.js';
import { readJsonBody } from '../body.js';
import { guardRateLimit, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { readCookie } from '../cookies.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import { createRateLimiter } from '../rate-limit.js';

const base = '/api/guest-storyteller';

export function createGuestRoutes(deps: HttpDependencies) {
  const creation = createRateLimiter({ max: 30, windowMs: 60_000 });
  const operations = createRateLimiter({ max: 180, windowMs: 60_000 });
  const name = deps.cookieName + '_guest';
  const flags = `Path=${base}; HttpOnly; SameSite=Strict${deps.secureCookies ? '; Secure' : ''}`;

  return async function handleGuest({ req, res, method, path }: RouteRequest) {
    const guests = deps.guestStorytellers;
    if (!guests || (path !== base && !path.startsWith(base + '/'))) return false;
    if (method !== 'POST') throw new HttpError(405, 'invalid-request', '仅支持 POST');
    const cookie = readCookie(req.headers.cookie, name) ?? '';
    const body = await readJsonBody(req, deps.bodyLimitBytes);
    try {
      if (path === base) {
        const { mode } = parseBody(simulationCreateSchema, body);
        if (mode !== 'live-storytelling') throw new HttpError(403, 'forbidden', '游客仅可使用说书辅助');
        if (cookie) guardRateLimitKey(operations, cookie);
        const { token, response } = await guests.open(cookie, () => guardRateLimit(creation, req, base));
        if (cookie !== token) res.setHeader('Set-Cookie', `${name}=${token}; ${flags}`);
        sendJson(res, 200, simulationResponseSchema.parse(response));
      } else {
        const parts = path.slice(base.length + 1).split('/');
        const id = pathIdentifier(parts[0]!);
        guardRateLimitKey(operations, cookie);
        if (parts.length === 2 && parts[1] === 'end') {
          await guests.end(cookie, id);
          res.setHeader('Set-Cookie', `${name}=; Max-Age=0; ${flags}`);
          sendJson(res, 200, { ok: true });
        } else if (parts.length === 1) {
          const operation = parseBody(simulationOperationSchema, body);
          const response = await guests.operate(cookie, id, operation);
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
