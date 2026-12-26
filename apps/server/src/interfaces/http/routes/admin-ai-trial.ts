import { modelFetch } from '../../../infrastructure/model-fetch.js';
import type { AccountId } from '@ticktale/core';
import { ChatCompletionError, testModelConnection } from '@ticktale/llm/client';
import {
  adjustAccountAiTrialRequestSchema, adjustAccountAiTrialResponseSchema, adminAiTrialOverviewSchema,
  aiSettingsTestResponseSchema, testAdminAiTrialConfigRequestSchema, updateAdminAiTrialConfigRequestSchema,
  type AdjustAccountAiTrialRequest, type AiSettingsTestResponse, type TestAdminAiTrialConfigRequest,
  type UpdateAdminAiTrialConfigRequest,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { requireAdmin, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

const ACCOUNT_TRIAL_PATH = /^\/api\/admin\/ai-trial\/accounts\/([^/]+)$/;

export async function handleAdminAiTrialRoutes(
  { req, res, method, path }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
): Promise<boolean> {
  if (path === '/api/admin/ai-trial' && method === 'GET') {
    const admin = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${admin.id}`);
    sendJson(res, 200, adminAiTrialOverviewSchema.parse(await deps.aiTrial.getAdminOverview()));
    return true;
  }

  if (path === '/api/admin/ai-trial' && method === 'PUT') {
    const admin = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${admin.id}`);
    const input = parseBody<UpdateAdminAiTrialConfigRequest>(
      updateAdminAiTrialConfigRequestSchema,
      await readJsonBody(req, deps.aiSettingsBodyLimitBytes),
    );
    sendJson(res, 200, adminAiTrialOverviewSchema.parse(await deps.aiTrial.updateAdminConfig(input)));
    return true;
  }

  if (path === '/api/admin/ai-trial/test' && method === 'POST') {
    const admin = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${admin.id}`);
    const input = parseBody<TestAdminAiTrialConfigRequest>(
      testAdminAiTrialConfigRequestSchema,
      await readJsonBody(req, deps.aiSettingsBodyLimitBytes),
    );
    const target = await deps.aiTrial.resolveAdminTestTarget(input);
    const startedAt = Date.now();
    let result: AiSettingsTestResponse;
    try {
      await testModelConnection({ ...target, fetch: modelFetch });
      result = { ok: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      if (!(error instanceof ChatCompletionError) || error.reason === 'budget') throw error;
      result = {
        ok: false,
        reason: error.reason === 'aborted' ? 'network' : error.reason,
        ...(error.status === undefined ? {} : { status: error.status }),
      };
    }
    sendJson(res, 200, aiSettingsTestResponseSchema.parse(result));
    return true;
  }

  const accountMatch = method === 'PATCH' ? ACCOUNT_TRIAL_PATH.exec(path) : null;
  if (accountMatch) {
    const admin = await requireAdmin(req, deps);
    guardRateLimitKey(limiter, `admin:${admin.id}`);
    const accountId = decodeURIComponent(accountMatch[1]!) as AccountId;
    const input = parseBody<AdjustAccountAiTrialRequest>(
      adjustAccountAiTrialRequestSchema,
      await readJsonBody(req, deps.bodyLimitBytes),
    );
    const account = await deps.aiTrial.adjustAccount(accountId, input);
    sendJson(res, 200, adjustAccountAiTrialResponseSchema.parse({ account }));
    return true;
  }

  return false;
}
