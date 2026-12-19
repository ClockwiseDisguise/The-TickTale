import type { AiPresetRecord, AiPresetRepository } from '@ticktale/accounts';
import { asc, eq, isNull } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

function toRecord({ capabilities, docsUrl, ...row }: typeof schema.aiPresets.$inferSelect): AiPresetRecord {
  return {
    ...row,
    ...(docsUrl === null ? {} : { docsUrl }),
    ...(capabilities === null ? {} : { capabilities }),
  };
}

/** 预设没有账号外键；禁用由 disabledAt 表达，删除为物理删除。 */
export function createPostgresAiPresetRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AiPresetRepository {
  const table = schema.aiPresets;
  return {
    async list(includeDisabled) {
      const rows = includeDisabled
        ? await database.select().from(table).orderBy(asc(table.createdAt), asc(table.id))
        : await database.select().from(table)
          .where(isNull(table.disabledAt))
          .orderBy(asc(table.createdAt), asc(table.id));
      return rows.map(toRecord);
    },
    async find(id) {
      const rows = await database.select().from(table).where(eq(table.id, id)).limit(1);
      return rows[0] && toRecord(rows[0]);
    },
    async insert(record) {
      await database.insert(table).values(record);
    },
    async update(record: AiPresetRecord) {
      await database.update(table)
        .set({
          name: record.name,
          baseUrl: record.baseUrl,
          docsUrl: record.docsUrl ?? null,
          capabilities: record.capabilities ?? null,
          revision: record.revision,
          updatedAt: record.updatedAt,
          disabledAt: record.disabledAt,
        })
        .where(eq(table.id, record.id));
    },
    async delete(id) {
      await database.delete(table).where(eq(table.id, id));
    },
  };
}
