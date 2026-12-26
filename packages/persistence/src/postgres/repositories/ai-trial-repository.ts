import type {
  AccountAiTrialRecord, AiTrialConfigRecord, AiTrialDailyUsageRecord, AiTrialPreferenceMode, AiTrialRepository,
  AiTrialTotalsRecord,
} from '@ticktale/accounts';
import { and, desc, eq, or, ne, gt, isNull, lte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { cleanTrialTokens, reservableUsage, trialChannelMatches } from '../../ai-trial-reservation.js';
import * as schema from '../schema/index.js';

const SINGLETON_ID = 'default';

export function createPostgresAiTrialRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AiTrialRepository {
  const configTable = schema.aiTrialConfig;
  const accountTable = schema.accountAiTrialUsage;
  const dailyTable = schema.aiTrialDailyUsage;
  const attempts = schema.aiTrialAttempts;

  const mapConfig = (row: typeof configTable.$inferSelect): AiTrialConfigRecord => ({
    configVersion: row.configVersion,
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
    resetGeneration: row.resetGeneration,
    accountId: row.accountId,
    mode: row.mode,
    periodKey: row.periodKey,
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
      const [row] = await database.insert(configTable).values({ id: SINGLETON_ID, ...record, configVersion: 1 })
        .onConflictDoUpdate({
          target: configTable.id,
          set: { ...record, configVersion: sql`${configTable.configVersion} + 1` },
        }).returning();
      return mapConfig(row!);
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
      const changes = {
        ...(patch.resetUsed ? { usedRequests: 0 } : {}),
        ...(patch.bonusRequests !== undefined ? { bonusRequests: patch.bonusRequests } : {}),
        ...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
        updatedAt: at,
      };
      const [row] = await database.insert(accountTable).values({
        accountId, ...changes, resetGeneration: patch.resetUsed ? 1 : 0,
      }).onConflictDoUpdate({
        target: accountTable.accountId,
        set: { ...changes, ...(patch.resetUsed ? { resetGeneration: sql`${accountTable.resetGeneration} + 1` } : {}) },
      }).returning();
      return mapAccount(row!);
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
    async reserve(input, now) {
      return database.transaction(async tx => {
        const { accountId, periodKey, attemptId, presetId, presetRevision, configVersion } = input;
        // 删除预设会通过外键清空配置，始终先锁预设。用量行始终按账号、站点的顺序锁定。
        const [preset] = await tx.select().from(schema.aiPresets).where(eq(schema.aiPresets.id, presetId)).for('share');
        const [config] = await tx.select().from(configTable).where(eq(configTable.id, SINGLETON_ID)).for('share');
        const [owner] = await tx.select({ status: schema.accounts.status }).from(schema.accounts)
          .where(eq(schema.accounts.id, accountId)).for('share');
        if (!config || !trialChannelMatches(input, config, preset, owner?.status)) return false;

        const at = now();
        await tx.insert(accountTable).values({ accountId, updatedAt: at }).onConflictDoNothing();
        const [account] = await tx.select().from(accountTable).where(eq(accountTable.accountId, accountId)).for('update');
        await tx.insert(dailyTable).values({ periodKey, updatedAt: at }).onConflictDoNothing();
        const [daily] = await tx.select().from(dailyTable).where(eq(dailyTable.periodKey, periodKey)).for('update');
        if (!account || !daily) throw new Error('trial ledger missing');

        // 锁等待可能跨过北京时间 04:00。
        const commitAt = now();
        const used = reservableUsage(input, config, account, daily.usedRequests, commitAt);
        if (used === undefined) return false;
        const inserted = await tx.insert(attempts).values({
          attemptId, accountId, periodKey, resetGeneration: account.resetGeneration, configVersion,
          presetId, presetRevision, state: 'reserved', createdAt: commitAt, updatedAt: commitAt,
        }).onConflictDoNothing().returning({ id: attempts.attemptId });
        if (inserted.length !== 1) return false;

        const accounts = await tx.update(accountTable).set({ periodKey, usedRequests: used + 1, updatedAt: commitAt })
          .where(eq(accountTable.accountId, accountId)).returning({ id: accountTable.accountId });
        const days = await tx.update(dailyTable).set({ usedRequests: daily.usedRequests + 1, updatedAt: commitAt })
          .where(eq(dailyTable.periodKey, periodKey)).returning({ id: dailyTable.periodKey });
        if (accounts.length !== 1 || days.length !== 1) throw new Error('trial usage ledger mismatch');
        return true;
      });
    },
    async dispatch(attemptId, at) {
      const rows = await database.update(attempts)
        .set({
          state: 'dispatched',
          updatedAt: at,
        })
        .where(and(
          eq(attempts.attemptId, attemptId),
          eq(attempts.state, 'reserved'),
        ))
        .returning({ id: attempts.attemptId });

      return rows.length === 1;
    },
    async settle(attemptId, tokens, at) {
      const { inputTokens: input, cachedTokens: cached, outputTokens: output } = cleanTrialTokens(tokens);
      await database.transaction(async tx => {
        const [attempt] = await tx.update(attempts)
          .set({
            state: 'settled',
            inputTokens: input,
            cachedTokens: cached,
            outputTokens: output,
            updatedAt: at,
          })
          .where(and(
            eq(attempts.attemptId, attemptId),
            eq(attempts.state, 'dispatched'),
          ))
          .returning();

        // 重复回执不再更新任何账本。
        if (!attempt) return;

        const accountRows = await tx.update(accountTable)
          .set({
            inputTokens: sql`${accountTable.inputTokens} + ${input}`,
            cachedTokens: sql`${accountTable.cachedTokens} + ${cached}`,
            outputTokens: sql`${accountTable.outputTokens} + ${output}`,
            updatedAt: sql`greatest(${accountTable.updatedAt}, ${at})`,
          })
          .where(eq(accountTable.accountId, attempt.accountId))
          .returning({ id: accountTable.accountId });

        const dailyRows = await tx.update(dailyTable)
          .set({
            inputTokens: sql`${dailyTable.inputTokens} + ${input}`,
            cachedTokens: sql`${dailyTable.cachedTokens} + ${cached}`,
            outputTokens: sql`${dailyTable.outputTokens} + ${output}`,
            updatedAt: sql`greatest(${dailyTable.updatedAt}, ${at})`,
          })
          .where(eq(dailyTable.periodKey, attempt.periodKey))
          .returning({ id: dailyTable.periodKey });

        if (accountRows.length !== 1 || dailyRows.length !== 1) {
          throw new Error('trial usage ledger mismatch');
        }
      });
    },
    async cancel(attemptId, at) {
      await database.transaction(async tx => {
        const [attempt] = await tx.update(attempts)
          .set({
            state: 'cancelled',
            updatedAt: at,
          })
          .where(and(
            eq(attempts.attemptId, attemptId),
            eq(attempts.state, 'reserved'),
          ))
          .returning();

        if (!attempt) return;

        await tx.update(accountTable)
          .set({
            usedRequests: sql`
              greatest(${accountTable.usedRequests} - 1, 0)
            `,
            updatedAt: at,
          })
          .where(and(
            eq(accountTable.accountId, attempt.accountId),
            eq(accountTable.periodKey, attempt.periodKey),
            eq(accountTable.resetGeneration, attempt.resetGeneration),
          ));

        const rows = await tx.update(dailyTable)
          .set({
            usedRequests: sql`
              greatest(${dailyTable.usedRequests} - 1, 0)
            `,
            updatedAt: at,
          })
          .where(eq(dailyTable.periodKey, attempt.periodKey))
          .returning({ id: dailyTable.periodKey });

        if (rows.length !== 1) {
          throw new Error('trial daily ledger missing');
        }
      });
    },
    async recordRequest(accountId, periodKey, at) {
      await database.transaction(async tx => {
        await tx.insert(accountTable).values({ accountId, periodKey, usedRequests: 1, updatedAt: at }).onConflictDoUpdate({
          target: accountTable.accountId,
          set: {
            periodKey,
            usedRequests: sql`case when ${accountTable.periodKey} = ${periodKey} then ${accountTable.usedRequests} + 1 else 1 end`,
            updatedAt: at,
          },
          // 迟到的旧周期请求仍计入对应的全站记录，不能覆盖账号新周期的用量。
          setWhere: or(isNull(accountTable.periodKey), lte(accountTable.periodKey, periodKey)),
        });
        await tx.insert(dailyTable).values({ periodKey, usedRequests: 1, updatedAt: at }).onConflictDoUpdate({
          target: dailyTable.periodKey,
          set: { usedRequests: sql`${dailyTable.usedRequests} + 1`, updatedAt: at },
        });
      });
    },
    async recordTokens(accountId, periodKey, tokens, at) {
      const input = Math.max(0, Math.trunc(tokens.inputTokens));
      const cached = Math.max(0, Math.trunc(tokens.cachedTokens));
      const output = Math.max(0, Math.trunc(tokens.outputTokens));
      if (!input && !cached && !output) return;
      await database.transaction(async tx => {
        await tx.insert(accountTable).values({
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
        await tx.insert(dailyTable).values({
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
      });
    },
  };
}
