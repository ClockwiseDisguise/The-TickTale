import { modelFetch } from '../../../infrastructure/model-fetch.js';
import { AccountError } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { ChatCompletionError, testModelConnection } from '@ticktale/llm/client';
import {
  aiPresetListResponseSchema, aiSettingsResponseSchema, aiSettingsTestResponseSchema,
  deleteAiSettingsResponseSchema, testAiSettingsRequestSchema, updateAiSettingsRequestSchema,
  updateAiTrialModeRequestSchema, updateAiTrialModeResponseSchema,
  type AiSettingsTestResponse, type TestAiSettingsRequest, type UpdateAiSettingsRequest, type UpdateAiTrialModeRequest,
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
      .map(({ id, name, baseUrl, docsUrl, capabilities }) => ({ id, name, baseUrl,
        ...(docsUrl === undefined ? {} : { docsUrl }),
        ...(capabilities === undefined ? {} : { capabilities }) }));
    sendJson(res, 200, aiPresetListResponseSchema.parse({ presets }));
    return true;
  }

  if (path === '/api/accounts/me/ai-settings/test' && method === 'POST') {
    const profile = await authenticate(req, deps);
    // 每次检测都会真实请求第三方服务，单独计桶避免占用保存配置的额度。
    guardRateLimitKey(limiter, `ai-settings-test:${profile.id}`);
    const input = parseBody<TestAiSettingsRequest>(
      testAiSettingsRequestSchema,
      await readJsonBody(req, deps.aiSettingsBodyLimitBytes),
    );
    sendJson(res, 200, aiSettingsTestResponseSchema.parse(await testConnection(deps, profile.id, input)));
    return true;
  }

  if (path === '/api/accounts/me/ai-settings/mode' && method === 'PUT') {
    const profile = await authenticate(req, deps);
    guardRateLimitKey(limiter, `ai-settings:${profile.id}`);
    const input = parseBody<UpdateAiTrialModeRequest>(
      updateAiTrialModeRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    await deps.aiTrial.setAccountMode(profile.id, input.mode);
    let hasPersonal = false;
    try {
      const current = await deps.aiSettings.get(profile.id);
      hasPersonal = current.entries.some(entry => entry.available && entry.hasKey);
    } catch { hasPersonal = false; }
    const trial = await deps.aiTrial.getAccountView(profile.id, hasPersonal);
    sendJson(res, 200, updateAiTrialModeResponseSchema.parse({ trial }));
    return true;
  }

  if (path === '/api/accounts/me/ai-settings' && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
    const profile = await authenticate(req, deps);
    // 按账号计数：配置操作只影响本人，避免与登录/好友等按 IP 的桶混用。
    guardRateLimitKey(limiter, `ai-settings:${profile.id}`);

    if (method === 'GET') {
      const settings = await deps.aiSettings.get(profile.id);
      const hasPersonal = settings.entries.some(entry => entry.available && entry.hasKey);
      const trial = await deps.aiTrial.getAccountView(profile.id, hasPersonal);
      sendJson(res, 200, aiSettingsResponseSchema.parse({ ...settings, trial }));
      return true;
    }

    if (method === 'PUT') {
      const input = parseBody<UpdateAiSettingsRequest>(
        updateAiSettingsRequestSchema,
        await readJsonBody(req, deps.aiSettingsBodyLimitBytes),
      );
      const settings = await deps.aiSettings.update(profile.id, input.entries);
      const hasPersonal = settings.entries.some(entry => entry.available && entry.hasKey);
      if (hasPersonal) {
        await deps.aiTrial.setAccountMode(profile.id, 'personal');
      }
      const trial = await deps.aiTrial.getAccountView(profile.id, hasPersonal);
      sendJson(res, 200, aiSettingsResponseSchema.parse({ ...settings, trial }));
      return true;
    }

    await deps.aiSettings.clear(profile.id);
    sendJson(res, 200, deleteAiSettingsResponseSchema.parse({ ok: true }));
    return true;
  }
  return false;
}

/** 只做一次最小请求验证凭据与地址；上游正文不回显，避免把服务商信息带进响应。 */
async function testConnection(
  deps: HttpDependencies,
  accountId: AccountId,
  input: TestAiSettingsRequest,
): Promise<AiSettingsTestResponse> {
  const preset = (await deps.aiPresets.listAvailable())
    .find(candidate => candidate.id === input.presetId);
  if (!preset) throw new AccountError('invalid-ai-settings', 'AI preset is unavailable');
  const saved = await savedEntry(deps, accountId, input);
  const apiKey = input.apiKey?.trim() || (saved?.presetId === input.presetId ? saved.apiKey : '') || '';
  if (!apiKey) throw new AccountError('invalid-ai-settings', 'API key is required for testing');

  const startedAt = Date.now();
  const thinking = input.thinking === undefined
    ? saved?.thinking
    : input.thinking === 'auto' ? undefined : input.thinking;
  const reasoningEffort = input.reasoningEffort === undefined ? saved?.reasoningEffort
    : input.reasoningEffort === 'auto' ? undefined : input.reasoningEffort;
  const maxTokens = input.maxTokens === undefined ? saved?.maxTokens : input.maxTokens ?? undefined;
  try {
    await testModelConnection({
      fetch: modelFetch,
      baseUrl: preset.baseUrl, apiKey, model: input.model.trim(),
      ...(preset.capabilities === undefined ? {} : { capabilities: preset.capabilities }),
      ...(thinking === undefined ? {} : { thinking }),
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      ...(maxTokens === undefined ? {} : { maxTokens }),
    });
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    if (!(error instanceof ChatCompletionError) || error.reason === 'budget') throw error;
    return {
      ok: false,
      reason: error.reason === 'aborted' ? 'network' : error.reason,
      ...(error.status === undefined ? {} : { status: error.status }),
    };
  }
}

/** 参数按同 id 继承；密钥只允许同预设复用，不可用旧预设只提供脱敏参数。 */
async function savedEntry(deps: HttpDependencies, accountId: AccountId, input: TestAiSettingsRequest) {
  if (!input.id) return undefined;
  const credential = (await deps.aiSettings.credentials(accountId)).find(candidate => candidate.id === input.id);
  if (credential) return credential;
  const summary = (await deps.aiSettings.get(accountId)).entries.find(candidate => candidate.id === input.id);
  return summary && { ...summary, apiKey: '', thinking: summary.thinking === 'auto' ? undefined : summary.thinking };
}
