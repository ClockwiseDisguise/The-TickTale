import type {
  AccountAiTrialRecord, AiTrialConfigRecord, AiTrialDailyUsageRecord, AiTrialPreferenceMode, AiTrialRepository,
  AiTrialTotalsRecord,
} from '@ticktale/accounts';
import { desc, eq, or, ne, gt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

const SINGLETON_ID = 'default';

export function createPostgresAiTrialRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AiTrialRepository {
  const configTable = schema.aiTrialConfig;
  const accountTable = schema.accountAiTrialUsage;
  const dailyTable = schema.aiTrialDailyUsage;

  const mapConfig = (row: typeof configTable.$inferSelect): AiTrialConfigRecord => ({
    enabled: row.enabled,
    presetId: row.presetId,
    presetRevision: row.presetRevision,
    model: row.model,
    encryptedKey: row.encryptedKey,
    thinking: row.thinking,
    reasoningEffort: row.reasoningEffort,
    maxTokens: row.maxTokens,
    defaultAccountQuota: row.defaultAccountQuota,
    dailySiteLimit: row.dailySiteLimit,
    maxAiSeats: row.maxAiSeats,
    updatedAt: row.updatedAt,
  });

  const mapAccount = (row: typeof accountTable.$inferSelect): AccountAiTrialRecord => ({
    accountId: row.accountId,
    mode: row.mode,
    usedRequests: row.usedRequests,
    bonusRequests: row.bonusRequests,
    disabled: row.disabled,
    inputTokens: row.inputTokens,
    cachedTokens: row.cachedTokens,
    outputTokens: row.outputTokens,
    updatedAt: row.updatedAt,
  });

  const mapDaily = (row: typeof dailyTable.$inferSelect): AiTrialDailyUsageRecord => ({
    periodKey: row.periodKey,
    usedRequests: row.usedRequests,
    inputTokens: row.inputTokens,
    cachedTokens: row.cachedTokens,
    outputTokens: row.outputTokens,
    updatedAt: row.updatedAt,
  });

  return {
    async getConfig() {
      const rows = await database.select().from(configTable).where(eq(configTable.id, SINGLETON_ID)).limit(1);
      return rows[0] ? mapConfig(rows[0]) : undefined;
    },
    async saveConfig(record) {
      await database.insert(configTable).values({ id: SINGLETON_ID, ...record }).onConflictDoUpdate({
        target: configTable.id,
        set: {
          enabled: record.enabled,
          presetId: record.presetId,
          presetRevision: record.presetRevision,
          model: record.model,
          encryptedKey: record.encryptedKey,
          thinking: record.thinking,
          reasoningEffort: record.reasoningEffort,
          maxTokens: record.maxTokens,
          defaultAccountQuota: record.defaultAccountQuota,
          dailySiteLimit: record.dailySiteLimit,
          maxAiSeats: record.maxAiSeats,
          updatedAt: record.updatedAt,
        },
      });
      return { ...record };
    },
    async getAccountUsage(accountId) {
      const rows = await database.select().from(accountTable).where(eq(accountTable.accountId, accountId)).limit(1);
      return rows[0] ? mapAccount(rows[0]) : undefined;
    },
    async listAccountUsages(limit = 100) {
      const rows = await database.select().from(accountTable)
        .where(or(gt(accountTable.usedRequests, 0), ne(accountTable.bonusRequests, 0), eq(accountTable.disabled, true)))
        .orderBy(desc(accountTable.updatedAt), desc(accountTable.usedRequests))
        .limit(limit);
      return rows.map(mapAccount);
    },
    async setAccountMode(accountId, mode: AiTrialPreferenceMode, at) {
      await database.insert(accountTable).values({
        accountId, mode, usedRequests: 0, bonusRequests: 0, disabled: false,
        inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
      }).onConflictDoUpdate({
        target: accountTable.accountId,
        set: { mode, updatedAt: at },
      });
      const rows = await database.select().from(accountTable).where(eq(accountTable.accountId, accountId)).limit(1);
      return mapAccount(rows[0]!);
    },
    async adjustAccount(accountId, patch, at) {
      const existing = await this.getAccountUsage(accountId);
      const next: AccountAiTrialRecord = {
        accountId,
        mode: existing?.mode ?? 'auto',
        usedRequests: patch.resetUsed ? 0 : (existing?.usedRequests ?? 0),
        bonusRequests: patch.bonusRequests ?? (existing?.bonusRequests ?? 0),
        disabled: patch.disabled ?? (existing?.disabled ?? false),
        inputTokens: existing?.inputTokens ?? 0,
        cachedTokens: existing?.cachedTokens ?? 0,
        outputTokens: existing?.outputTokens ?? 0,
        updatedAt: at,
      };
      await database.insert(accountTable).values(next).onConflictDoUpdate({
        target: accountTable.accountId,
        set: {
          usedRequests: next.usedRequests,
          bonusRequests: next.bonusRequests,
          disabled: next.disabled,
          updatedAt: at,
        },
      });
      return next;
    },
    async getDailyUsage(periodKey) {
      const rows = await database.select().from(dailyTable).where(eq(dailyTable.periodKey, periodKey)).limit(1);
      return rows[0] ? mapDaily(rows[0]) : undefined;
    },
    async getTotals(): Promise<AiTrialTotalsRecord> {
      const rows = await database.select({
        usedRequests: sql<number>`coalesce(sum(${dailyTable.usedRequests}), 0)::int`,
        inputTokens: sql<number>`coalesce(sum(${dailyTable.inputTokens}), 0)::bigint`,
        cachedTokens: sql<number>`coalesce(sum(${dailyTable.cachedTokens}), 0)::bigint`,
        outputTokens: sql<number>`coalesce(sum(${dailyTable.outputTokens}), 0)::bigint`,
      }).from(dailyTable);
      const row = rows[0];
      return {
        usedRequests: Number(row?.usedRequests ?? 0),
        inputTokens: Number(row?.inputTokens ?? 0),
        cachedTokens: Number(row?.cachedTokens ?? 0),
        outputTokens: Number(row?.outputTokens ?? 0),
      };
    },
    async recordRequest(accountId, periodKey, at) {
      await database.insert(accountTable).values({
        accountId, mode: 'auto', usedRequests: 1, bonusRequests: 0, disabled: false,
        inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
      }).onConflictDoUpdate({
        target: accountTable.accountId,
        set: { usedRequests: sql`${accountTable.usedRequests} + 1`, updatedAt: at },
      });
      await database.insert(dailyTable).values({
        periodKey, usedRequests: 1, inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
      }).onConflictDoUpdate({
        target: dailyTable.periodKey,
        set: { usedRequests: sql`${dailyTable.usedRequests} + 1`, updatedAt: at },
      });
    },
    async recordTokens(accountId, periodKey, tokens, at) {
      const input = Math.max(0, Math.trunc(tokens.inputTokens));
      const cached = Math.max(0, Math.trunc(tokens.cachedTokens));
      const output = Math.max(0, Math.trunc(tokens.outputTokens));
      if (!input && !cached && !output) return;
      await database.insert(accountTable).values({
        accountId, mode: 'auto', usedRequests: 0, bonusRequests: 0, disabled: false,
        inputTokens: input, cachedTokens: cached, outputTokens: output, updatedAt: at,
      }).onConflictDoUpdate({
        target: accountTable.accountId,
        set: {
          inputTokens: sql`${accountTable.inputTokens} + ${input}`,
          cachedTokens: sql`${accountTable.cachedTokens} + ${cached}`,
          outputTokens: sql`${accountTable.outputTokens} + ${output}`,
          updatedAt: at,
        },
      });
      await database.insert(dailyTable).values({
        periodKey, usedRequests: 0, inputTokens: input, cachedTokens: cached, outputTokens: output, updatedAt: at,
      }).onConflictDoUpdate({
        target: dailyTable.periodKey,
        set: {
          inputTokens: sql`${dailyTable.inputTokens} + ${input}`,
          cachedTokens: sql`${dailyTable.cachedTokens} + ${cached}`,
          outputTokens: sql`${dailyTable.outputTokens} + ${output}`,
          updatedAt: at,
        },
      });
    },
  };
}
