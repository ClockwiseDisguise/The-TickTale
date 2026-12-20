import { publicConfigSchema } from '@ticktale/protocol';
import { authenticate, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';

export async function handleSystemRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
): Promise<boolean> {
  if (method === 'GET' && path === '/api/voice') {
    const id = url.searchParams.get('roomId') ?? '';
    res.setHeader('Cache-Control', 'private, no-store');
    const enabled = deps.voiceEnabled && /^\d{6}$/.test(id) && await deps.voiceEnabled(id, (await authenticate(req, deps)).id);
    sendJson(res, 200, { enabled: !!enabled });
    return true;
  }

  if (method === 'GET' && path === '/api/config') {
    const admissionPlugins = (await deps.admissions.effective()).map(({ descriptor }) => ({
      id: descriptor.id,
      title: descriptor.title,
      fields: descriptor.fields,
      ...(descriptor.linkParam ? { linkParam: descriptor.linkParam } : {}),
    }));
    sendJson(res, 200, publicConfigSchema.parse({ admissionPlugins }));
    return true;
  }

  if (method === 'GET' && path === '/api/health') {
    sendJson(res, 200, { ok: true, storage: deps.storage, ...(url.searchParams.get('release') === '1' && deps.release ? { release: deps.release.status() } : {}) });
    return true;
  }
  return false;
}
