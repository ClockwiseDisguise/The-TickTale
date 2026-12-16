import { baseScriptIds, builtInScripts } from '@ticktale/content/roles';
import {
  createCustomScriptRequestSchema, customScriptListQuerySchema, customScriptListResponseSchema,
  customScriptResponseSchema, importCustomScriptResponseSchema, saveScriptPreferencesSchema, scriptPreferencesSchema, updateCustomScriptRequestSchema,
  type CreateCustomScriptRequest, type CustomScriptListQuery, type SaveScriptPreferences, type UpdateCustomScriptRequest,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticate, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

const SCRIPT_ITEM = /^\/api\/scripts\/([^/]+)$/;
const SCRIPT_IMPORT = /^\/api\/scripts\/([^/]+)\/import$/;
const builtInIds = new Set<string>(builtInScripts.map(script => script.id));

/** 只把分页字段转成数字；重复 query 参数按 400 拒绝，避免取值不确定。 */
function queryObject(url: URL): Record<string, unknown> {
  const entries = [...url.searchParams];
  if (new Set(entries.map(([key]) => key)).size !== entries.length) {
    throw new HttpError(400, 'invalid-request', 'duplicate query parameter');
  }
  return Object.fromEntries(entries.map(([key, value]) => [
    key, (key === 'offset' || key === 'limit') && /^\d+$/.test(value) ? Number(value) : value,
  ]));
}

/** 剧本请求体结构不合法统一报 invalid-script；JSON 与 Content-Type 错误仍由 readJsonBody 处理。 */
function parseScriptBody<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, 'invalid-script', 'invalid script body');
  return result.data;
}

/** `/api/scripts*` 全部先鉴权再按账号限流；读取与写入共用一个桶。 */
export async function handleScriptsRoutes(
  { req, res, method, path, url }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
): Promise<boolean> {
  if (path !== '/api/scripts' && !path.startsWith('/api/scripts/')) return false;
  const actor = await authenticate(req, deps);
  guardRateLimitKey(limiter, `scripts:${actor.id}`);

  if (path === '/api/scripts/preferences') {
    if (method === 'GET') {
      sendJson(res, 200, scriptPreferencesSchema.parse(await deps.customScripts.getPreferences(actor.id, baseScriptIds)));
      return true;
    }
    if (method === 'PUT') {
      const { previous, ...input } = parseScriptBody<SaveScriptPreferences>(saveScriptPreferencesSchema, await readJsonBody(req, deps.bodyLimitBytes));
      const saved = await deps.customScripts.savePreferences(actor.id, input, builtInIds, previous);
      sendJson(res, 200, scriptPreferencesSchema.parse(saved));
      return true;
    }
    return false;
  }

  if (path === '/api/scripts' && method === 'GET') {
    const input = parseBody<CustomScriptListQuery>(customScriptListQuerySchema, queryObject(url));
    sendJson(res, 200, customScriptListResponseSchema.parse(await deps.customScripts.listMine(actor.id, input)));
    return true;
  }

  if (path === '/api/scripts' && method === 'POST') {
    const input = parseScriptBody<CreateCustomScriptRequest>(
      createCustomScriptRequestSchema, await readJsonBody(req, deps.bodyLimitBytes),
    );
    sendJson(res, 201, customScriptResponseSchema.parse({ script: await deps.customScripts.create(actor.id, input) }));
    return true;
  }

  const importMatch = SCRIPT_IMPORT.exec(path);
  if (importMatch && method === 'POST') {
    const result = await deps.customScripts.importRef(actor.id, pathIdentifier(importMatch[1]!));
    sendJson(res, 200, importCustomScriptResponseSchema.parse(result));
    return true;
  }

  const itemMatch = SCRIPT_ITEM.exec(path);
  if (!itemMatch) return false;
  const scriptId = pathIdentifier(itemMatch[1]!);

  if (method === 'GET') {
    sendJson(res, 200, customScriptResponseSchema.parse({ script: await deps.customScripts.get(actor.id, scriptId) }));
    return true;
  }

  if (method === 'PATCH') {
    const input = parseScriptBody<UpdateCustomScriptRequest>(
      updateCustomScriptRequestSchema, await readJsonBody(req, deps.bodyLimitBytes),
    );
    sendJson(res, 200, customScriptResponseSchema.parse({ script: await deps.customScripts.update(actor.id, scriptId, input) }));
    return true;
  }

  if (method === 'DELETE') {
    await deps.customScripts.removeRef(actor.id, scriptId);
    res.writeHead(204);
    res.end();
    return true;
  }

  return false;
}
