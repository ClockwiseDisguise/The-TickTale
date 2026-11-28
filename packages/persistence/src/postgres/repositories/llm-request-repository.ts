import { DEFAULT_LLM_BODY_RETENTION_MS } from '@ticktale/accounts';
import type { LlmRequestRepository } from '@ticktale/accounts';
import { and, desc, eq, getTableColumns, gte, lte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { emptyLlmBodies, llmLateReceipt, llmRequestCompletion, llmRequestOutcome, llmRequestStart } from '../../llm-request-records.js';
import { recordPageSize, recordsPage } from '../../records-page.js';
import * as schema from '../schema/index.js';

const { llmRequestRecords: requests } = schema;
const {
  requestBody: _request, responseBody: _response, responseText: _text,
  parsedResult: _parsed, executionResult: _execution, error: _error, ...metadataColumns
} = getTableColumns(requests);
const byAttemptId = sql`${requests.attemptId} collate "C"`;

export function createPostgresLlmRequestRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): LlmRequestRepository {
  return {
    async start(input) {
      await database.insert(requests).values(llmRequestStart(input)).onConflictDoNothing({ target: requests.attemptId });
    },
    async complete(attemptId, completion) {
      await database.transaction(async tx => {
        const [request] = await tx.select({ status: requests.status, expired: requests.expired })
          .from(requests).where(eq(requests.attemptId, attemptId)).for('update');
        if (request?.status !== 'pending') return;
        await tx.update(requests).set(llmRequestCompletion(request, completion)).where(eq(requests.attemptId, attemptId));
      });
    },
    async setOutcome(attemptId, outcome) {
      await database.transaction(async tx => {
        const [request] = await tx.select({
          expired: requests.expired,
          parseStatus: requests.parseStatus, executionStatus: requests.executionStatus,
          parsedResult: requests.parsedResult, executionResult: requests.executionResult,
        }).from(requests).where(eq(requests.attemptId, attemptId)).for('update');
        if (!request) return;
        await tx.update(requests).set(llmRequestOutcome(request, outcome)).where(eq(requests.attemptId, attemptId));
      });
    },
    async list(query) {
      const limit = recordPageSize(query.limit, 100);
      const rows = await database.select(metadataColumns).from(requests).where(and(
        query.gameId === undefined ? undefined : eq(requests.gameId, query.gameId),
        query.actorId === undefined ? undefined : eq(requests.actorId, query.actorId),
        query.actorKind === undefined ? undefined : eq(requests.actorKind, query.actorKind),
        query.roleId === undefined ? undefined : eq(requests.roleId, query.roleId),
        query.seat === undefined ? undefined : eq(requests.seat, query.seat),
        query.task === undefined ? undefined : eq(requests.task, query.task),
        query.model === undefined ? undefined : eq(requests.model, query.model),
        query.status === undefined ? undefined : eq(requests.status, query.status),
        query.startedFrom === undefined ? undefined : gte(requests.startedAt, query.startedFrom),
        query.startedTo === undefined ? undefined : lte(requests.startedAt, query.startedTo),
        query.after && sql`(${requests.startedAt}, ${byAttemptId}) < (${query.after.startedAt}, ${query.after.attemptId})`,
      )).orderBy(desc(requests.startedAt), sql`${byAttemptId} desc`).limit(limit + 1);
      return recordsPage(rows, limit, ({ attemptId, startedAt }) => ({ attemptId, startedAt }));
    },
    async summarize(gameId) {
      const [summary] = await database.select({
        requestCount: sql<number>`count(*)`.mapWith(Number),
        succeededCount: sql<number>`count(*) filter (where ${requests.status} = 'succeeded')`.mapWith(Number),
        failedCount: sql<number>`count(*) filter (where ${requests.status} = 'failed')`.mapWith(Number),
        cancelledCount: sql<number>`count(*) filter (where ${requests.status} = 'cancelled')`.mapWith(Number),
        pendingCount: sql<number>`count(*) filter (where ${requests.status} = 'pending')`.mapWith(Number),
        usageReportedCount: sql<number>`count(${requests.usage}->>'inputTokens')`.mapWith(Number),
        inputTokens: sql<number>`coalesce(sum((${requests.usage}->>'inputTokens')::bigint), 0)`.mapWith(Number),
        outputTokens: sql<number>`coalesce(sum((${requests.usage}->>'outputTokens')::bigint), 0)`.mapWith(Number),
        cacheReportedCount: sql<number>`count(${requests.usage}->>'cachedInputTokens')`.mapWith(Number),
        cacheEligibleInputTokens: sql<number>`coalesce(sum((${requests.usage}->>'inputTokens')::bigint) filter (where ${requests.usage}->>'cachedInputTokens' is not null), 0)`.mapWith(Number),
        cachedInputTokens: sql<number>`coalesce(sum((${requests.usage}->>'cachedInputTokens')::bigint), 0)`.mapWith(Number),
        models: sql<string[]>`coalesce(array_agg(distinct ${requests.model} order by ${requests.model}), array[]::text[])`,
      }).from(requests).where(eq(requests.gameId, gameId));
      return summary!;
    },
    async detail(attemptId) {
      const [request] = await database.select().from(requests).where(eq(requests.attemptId, attemptId)).limit(1);
      return request;
    },
    async attachLateReceipt(id, receipt) {
      await database.transaction(async tx => {
        const [row] = await tx.select({ expired: requests.expired, status: requests.status, error: requests.error,
          responseText: requests.responseText, responseBody: requests.responseBody, usage: requests.usage })
          .from(requests).where(eq(requests.attemptId, id)).for('update');
        const changes = row && llmLateReceipt(row, receipt);
        if (changes) await tx.update(requests).set(changes).where(eq(requests.attemptId, id));
      });
    },
    async interruptPending(now) {
      return database.transaction(async tx => {
        let count = 0;
        for (const expired of [false, true]) {
          const changed = tx.$with('interrupted_attempts').as(tx.update(requests)
            .set({ status: 'cancelled', completedAt: now, parseStatus: sql`case when ${requests.parseStatus} = 'pending' then 'skipped' else ${requests.parseStatus} end`, error: expired ? null : { code: 'process-interrupted' } })
            .where(and(eq(requests.status, 'pending'), eq(requests.expired, expired))).returning({ id: requests.attemptId }));
          const [row] = await tx.with(changed).select({ n: sql<number>`count(*)::int` }).from(changed);
          count += row?.n ?? 0;
        }
        // The transport receipt can commit before the independent parse receipt.
        const parses = tx.$with('interrupted_parses').as(tx.update(requests).set({ parseStatus: 'interrupted' })
          .where(eq(requests.parseStatus, 'pending')).returning({ id: requests.attemptId }));
        const [row] = await tx.with(parses).select({ n: sql<number>`count(*)::int` }).from(parses);
        return count + (row?.n ?? 0);
      });
    },
    async expireBodies(now, retentionMs = DEFAULT_LLM_BODY_RETENTION_MS) {
      const expired = database.$with('expired_attempts').as(
        database.update(requests).set({ ...emptyLlmBodies, expired: true })
          .where(and(eq(requests.expired, false), lte(requests.startedAt, now - retentionMs)))
          .returning({ attemptId: requests.attemptId }),
      );
      const [result] = await database.with(expired).select({ count: sql<number>`count(*)::int` }).from(expired);
      return result?.count ?? 0;
    },
  };
}
