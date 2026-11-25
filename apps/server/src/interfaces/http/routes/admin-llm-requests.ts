import type { GameId, RoleId } from '@ticktale/core';
import { llmRequestDetailSchema, llmRequestListQuerySchema, llmRequestListSchema } from '@ticktale/protocol';
import { guardRateLimitKey, parseBody, pathIdentifier, requireAdmin, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleAdminLlmRequests(route: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const match = /^\/api\/admin\/llm-requests(?:\/([^/]+)(\/export)?)?$/.exec(route.path);
  if (route.method !== 'GET' || !match) return false;
  route.res.setHeader('Cache-Control', 'no-store');
  const actor = await requireAdmin(route.req, deps);
  guardRateLimitKey(limiter, 'admin:' + actor.id);
  try { return await readTrace(route, deps, match); }
  catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(500, 'internal-error', 'model request read failed');
  }
}

async function readTrace({ res, url }: RouteRequest, deps: HttpDependencies, match: RegExpExecArray) {
  // A newly expired body must be inaccessible even between scheduled sweeps.
  await deps.llmRequests.expireBodies((deps.now ?? Date.now)(), (deps.llmTraceRetentionDays ?? 7) * 86_400_000);
  if (match[1]) {
    if (url.search) throw new HttpError(400, 'invalid-request', 'unexpected query');
    const id = pathIdentifier(match[1]);
    const detail = await deps.llmRequests.detail(id);
    if (!detail) throw new HttpError(404, 'game-record-not-found', 'model request not found');
    if (match[2]) res.setHeader('Content-Disposition', 'attachment; filename="llm-' + id + '.json"');
    sendJson(res, 200, llmRequestDetailSchema.parse(detail));
  } else {
    const params = Object.fromEntries(url.searchParams);
    if (Object.keys(params).length !== url.searchParams.size) throw new HttpError(400, 'invalid-request', 'duplicate query parameter');
    const { afterStartedAt, afterAttemptId, gameId, roleId, ...query } = parseBody(llmRequestListQuerySchema, params);
    const page = await deps.llmRequests.list({ ...query, gameId: gameId as GameId | undefined, roleId: roleId as RoleId | undefined,
      ...(afterAttemptId && { after: { startedAt: afterStartedAt!, attemptId: afterAttemptId } }) });
    sendJson(res, 200, llmRequestListSchema.parse(page));
  }
  return true;
}
