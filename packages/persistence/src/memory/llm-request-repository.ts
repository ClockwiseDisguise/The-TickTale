import { DEFAULT_LLM_BODY_RETENTION_MS } from '@ticktale/accounts';
import type { GameArchiveRepository, LlmRequestDetail, LlmRequestRepository, LlmUsageSummary } from '@ticktale/accounts';
import { emptyLlmBodies, llmLateReceipt, llmRequestCompletion, llmRequestMetadata, llmRequestOutcome, llmRequestStart } from '../llm-request-records.js';
import { compareRecordIds, recordPageSize, recordsPage } from '../records-page.js';

export function createInMemoryLlmRequestRepository(archive: GameArchiveRepository): LlmRequestRepository {
  const requests = new Map<string, LlmRequestDetail>();
  return {
    async start(input) {
      if (requests.has(input.attemptId)) return;
      if (!await archive.detail({ kind: 'admin' }, input.gameId)) throw new Error('game archive does not exist');
      if (!requests.has(input.attemptId)) requests.set(input.attemptId, structuredClone(llmRequestStart(input)));
    },
    async complete(attemptId, completion) {
      const request = requests.get(attemptId);
      if (request?.status !== 'pending') return;
      requests.set(attemptId, { ...request, ...structuredClone(llmRequestCompletion(request, completion)) });
    },
    async setOutcome(attemptId, outcome) {
      const request = requests.get(attemptId);
      if (!request) return;
      requests.set(attemptId, { ...request, ...structuredClone(llmRequestOutcome(request, outcome)) });
    },
    async list(query) {
      const rows = [...requests.values()].filter(request =>
        (query.gameId === undefined || request.gameId === query.gameId)
        && (query.actorId === undefined || request.actorId === query.actorId)
        && (query.actorKind === undefined || request.actorKind === query.actorKind)
        && (query.roleId === undefined || request.roleId === query.roleId)
        && (query.seat === undefined || request.seat === query.seat)
        && (query.task === undefined || request.task === query.task)
        && (query.model === undefined || request.model === query.model)
        && (query.status === undefined || request.status === query.status)
        && (query.startedFrom === undefined || request.startedAt >= query.startedFrom)
        && (query.startedTo === undefined || request.startedAt <= query.startedTo)
        && (!query.after || request.startedAt < query.after.startedAt
          || (request.startedAt === query.after.startedAt && compareRecordIds(request.attemptId, query.after.attemptId) < 0)))
        .sort((left, right) => right.startedAt - left.startedAt || compareRecordIds(right.attemptId, left.attemptId))
        .map(llmRequestMetadata);
      return structuredClone(recordsPage(rows, recordPageSize(query.limit, 100), ({ attemptId, startedAt }) => ({ attemptId, startedAt })));
    },
    async summarize(gameId) {
      const rows = [...requests.values()].filter(row => row.gameId === gameId);
      const reported = rows.filter(row => row.usage !== null);
      const cached = reported.filter(row => row.usage!.cachedInputTokens !== undefined);
      const sum = (items: typeof rows, field: 'inputTokens' | 'outputTokens' | 'cachedInputTokens') => items.reduce((total, row) => total + (row.usage?.[field] ?? 0), 0);
      return {
        requestCount: rows.length, succeededCount: rows.filter(row => row.status === 'succeeded').length,
        failedCount: rows.filter(row => row.status === 'failed').length, cancelledCount: rows.filter(row => row.status === 'cancelled').length,
        pendingCount: rows.filter(row => row.status === 'pending').length, usageReportedCount: reported.length,
        inputTokens: sum(reported, 'inputTokens'), outputTokens: sum(reported, 'outputTokens'),
        cacheReportedCount: cached.length, cacheEligibleInputTokens: sum(cached, 'inputTokens'), cachedInputTokens: sum(cached, 'cachedInputTokens'),
        models: [...new Set(rows.map(row => row.model))].sort(),
      } satisfies LlmUsageSummary;
    },
    async detail(attemptId) {
      return structuredClone(requests.get(attemptId));
    },
    async attachLateReceipt(id, receipt) {
      const row = requests.get(id);
      const changes = row && llmLateReceipt(row, receipt);
      if (row && changes) requests.set(id, { ...row, ...structuredClone(changes) });
    },
    async interruptPending(now) {
      let count = 0;
      for (const [id, request] of requests) {
        if (request.status === 'pending') {
          requests.set(id, { ...request, status: 'cancelled', completedAt: now, parseStatus: request.parseStatus === 'pending' ? 'skipped' : request.parseStatus,
            error: request.expired ? null : { code: 'process-interrupted' } });
        } else if (request.parseStatus === 'pending') {
          requests.set(id, { ...request, parseStatus: 'interrupted' });
        } else continue;
        count++;
      }
      return count;
    },
    async expireBodies(now, retentionMs = DEFAULT_LLM_BODY_RETENTION_MS) {
      let count = 0;
      for (const [attemptId, request] of requests) {
        if (request.expired || request.startedAt > now - retentionMs) continue;
        requests.set(attemptId, { ...request, ...emptyLlmBodies, expired: true });
        count += 1;
      }
      return count;
    },
  };
}
