import { publicConfigSchema } from '@ticktale/protocol';
import { sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';

export function handleSystemRoutes(
  { res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
): boolean {
  if (method === 'GET' && path === '/api/config') {
    sendJson(res, 200, publicConfigSchema.parse({
      registrationMode: deps.registrationMode,
    }));
    return true;
  }

  if (method === 'GET' && path === '/api/health') {
    sendJson(res, 200, { ok: true, storage: deps.storage, ...(url.searchParams.get('release') === '1' && deps.release ? { release: deps.release.status() } : {}) });
    return true;
  }
  return false;
}
