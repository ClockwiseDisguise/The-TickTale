import type { GameId } from '@ticktale/core';
import { llmUsageSummarySchema } from '@ticktale/protocol';
import { guardRateLimitKey, pathIdentifier, requireAdmin, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';
import { readGameRecords } from './game-records.js';

export async function handleAdminGameRecordsRoutes(route: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const match = /^\/api\/admin\/games(?:\/([^/]+)(\/(?:events|ai-usage))?)?$/.exec(route.path);
  if (route.method !== 'GET' || !match) return false;
  const actor = await requireAdmin(route.req, deps);
  guardRateLimitKey(limiter, 'admin:' + actor.id);
  if (match[2] === '/ai-usage') {
    route.res.setHeader('Cache-Control', 'no-store');
    if (route.url.search) throw new HttpError(400, 'invalid-request', 'unexpected usage query');
    const gameId = pathIdentifier(match[1]!) as GameId;
    if (!await deps.gameArchive.detail({ kind: 'admin' }, gameId)) throw new HttpError(404, 'game-record-not-found', 'game not found');
    sendJson(route.res, 200, llmUsageSummarySchema.parse(await deps.llmRequests.summarize(gameId)));
    return true;
  }
  return readGameRecords(route, deps, { kind: 'admin' }, match);
}
