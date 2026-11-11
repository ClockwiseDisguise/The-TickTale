import type { AiPresetRecord, AiPresetRepository } from '@ticktale/accounts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/** 预设没有账号外键；归档与失效分别由 archivedAt / invalidatedAt 表达，读取方可选择是否包含。 */
export function createPostgresAiPresetRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AiPresetRepository {
  const table = schema.aiPresets;
  return {
    async list(includeArchived) {
      const rows = includeArchived
        ? await database.select().from(table).orderBy(asc(table.createdAt), asc(table.id))
        : await database.select().from(table)
          .where(and(isNull(table.archivedAt), isNull(table.invalidatedAt)))
          .orderBy(asc(table.createdAt), asc(table.id));
      return rows.map((row) => ({ ...row }));
    },
    async find(id) {
      const rows = await database.select().from(table).where(eq(table.id, id)).limit(1);
      return rows[0] && { ...rows[0] };
    },
    async insert(record) {
      await database.insert(table).values(record);
    },
    async update(record: AiPresetRecord) {
      await database.update(table)
        .set({
          name: record.name,
          baseUrl: record.baseUrl,
          revision: record.revision,
          updatedAt: record.updatedAt,
          archivedAt: record.archivedAt,
          invalidatedAt: record.invalidatedAt,
        })
        .where(eq(table.id, record.id));
    },
  };
}
