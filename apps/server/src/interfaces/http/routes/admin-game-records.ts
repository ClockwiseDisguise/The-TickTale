import type { GameId } from '@ticktale/core';
import { analyticsQuerySchema, analyticsResponseSchema, llmUsageSummarySchema } from '@ticktale/protocol';
import { guardRateLimitKey, parseBody, pathIdentifier, requireAdmin, sendJson, type RouteRequest } from '../context.js';
import { analyzeGames } from '../../../application/records/analytics.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';
import { readGameRecords } from './game-records.js';

export async function handleAdminGameRecordsRoutes(route: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const match = /^\/api\/admin\/games(?:\/([^/]+)(\/(?:events|ai-usage))?)?$/.exec(route.path);
  if (route.method !== 'GET' || (!match && route.path !== '/api/admin/analytics')) return false;
  const actor = await requireAdmin(route.req, deps);
  guardRateLimitKey(limiter, 'admin:' + actor.id);
  route.res.setHeader('Cache-Control', 'no-store');
  if (!match) {
    const params = Object.fromEntries(route.url.searchParams);
    if (Object.keys(params).length !== route.url.searchParams.size) throw new HttpError(400, 'invalid-request', 'duplicate query parameter');
    const query = parseBody(analyticsQuerySchema, params);
    const summary = await analyzeGames(deps.gameArchive, query, deps.now?.() ?? Date.now());
    summary.accountVisits = await deps.accountVisits?.(summary.fromDate, summary.toDate);
    sendJson(route.res, 200, analyticsResponseSchema.parse(summary));
    return true;
  }
  if (match[2] === '/ai-usage') {
    if (route.url.search) throw new HttpError(400, 'invalid-request', 'unexpected usage query');
    const gameId = pathIdentifier(match[1]!) as GameId;
    if (!await deps.gameArchive.detail({ kind: 'admin' }, gameId)) throw new HttpError(404, 'game-record-not-found', 'game not found');
    sendJson(route.res, 200, llmUsageSummarySchema.parse(await deps.llmRequests.summarize(gameId)));
    return true;
  }
  return readGameRecords(route, deps, { kind: 'admin' }, match);
}
