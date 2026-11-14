import {
  aiPresetListResponseSchema, aiSettingsResponseSchema, deleteAiSettingsResponseSchema,
  updateAiSettingsRequestSchema, type UpdateAiSettingsRequest,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticate, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleAiSettingsRoutes(
  { req, res, method, path }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
): Promise<boolean> {
  if (method === 'GET' && path === '/api/ai-presets') {
    const profile = await authenticate(req, deps);
    guardRateLimitKey(limiter, `ai-settings:${profile.id}`);
    // 只暴露可选项；禁用或删除的预设不返回，引用它的账号条目由 accounts 标记为不可用。
    const presets = (await deps.aiPresets.listAvailable())
      .map(({ id, name, baseUrl }) => ({ id, name, baseUrl }));
    sendJson(res, 200, aiPresetListResponseSchema.parse({ presets }));
    return true;
  }

  if (path === '/api/accounts/me/ai-settings' && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
    const profile = await authenticate(req, deps);
    // 按账号计数：配置操作只影响本人，避免与登录/好友等按 IP 的桶混用。
    guardRateLimitKey(limiter, `ai-settings:${profile.id}`);

    if (method === 'GET') {
      sendJson(res, 200, aiSettingsResponseSchema.parse(await deps.aiSettings.get(profile.id)));
      return true;
    }

    if (method === 'PUT') {
      const input = parseBody<UpdateAiSettingsRequest>(
        updateAiSettingsRequestSchema,
        await readJsonBody(req, deps.aiSettingsBodyLimitBytes),
      );
      sendJson(res, 200, aiSettingsResponseSchema.parse(await deps.aiSettings.update(profile.id, input.entries)));
      return true;
    }

    await deps.aiSettings.clear(profile.id);
    sendJson(res, 200, deleteAiSettingsResponseSchema.parse({ ok: true }));
    return true;
  }
  return false;
}
