import type { AiSettingsRecord, AiSettingsRepository } from '@ticktale/accounts';
import { eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/** 配置整条覆盖；账号删除由外键级联清理。 */
export function createPostgresAiSettingsRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AiSettingsRepository {
  const table = schema.accountAiSettings;
  return {
    async find(accountId) {
      const rows = await database.select().from(table).where(eq(table.accountId, accountId)).limit(1);
      const row = rows[0];
      return row && { accountId: row.accountId, payload: row.payload, updatedAt: row.updatedAt };
    },
    async upsert(record: AiSettingsRecord) {
      await database.insert(table).values(record).onConflictDoUpdate({
        target: table.accountId,
        set: { payload: record.payload, updatedAt: record.updatedAt },
      });
    },
    async delete(accountId) {
      await database.delete(table).where(eq(table.accountId, accountId));
    },
  };
}
