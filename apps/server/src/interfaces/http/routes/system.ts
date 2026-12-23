import { publicConfigSchema } from '@ticktale/protocol';
import { sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';

export async function handleSystemRoutes(
  { res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
): Promise<boolean> {
  if (method === 'GET' && path === '/api/config') {
    const admissionPlugins = (await deps.admissions.effective()).map(({ descriptor }) => ({
      id: descriptor.id,
      title: descriptor.title,
      fields: descriptor.fields,
      ...(descriptor.linkParam ? { linkParam: descriptor.linkParam } : {}),
    }));
    sendJson(res, 200, publicConfigSchema.parse({ admissionPlugins, captchaEnabled: deps.captchaSettings.enabled }));
    return true;
  }

  if (method === 'GET' && path === '/api/health') {
    sendJson(res, 200, { ok: true, storage: deps.storage, ...(url.searchParams.get('release') === '1' && deps.release ? { release: deps.release.status() } : {}) });
    return true;
  }
  return false;
}
