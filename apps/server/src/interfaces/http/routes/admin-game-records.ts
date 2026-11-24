import { guardRateLimitKey, requireAdmin, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';
import { readGameRecords } from './game-records.js';

export async function handleAdminGameRecordsRoutes(route: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const match = /^\/api\/admin\/games(?:\/([^/]+)(\/events)?)?$/.exec(route.path);
  if (route.method !== 'GET' || !match) return false;
  const actor = await requireAdmin(route.req, deps);
  guardRateLimitKey(limiter, 'admin:' + actor.id);
  return readGameRecords(route, deps, { kind: 'admin' }, match);
}
