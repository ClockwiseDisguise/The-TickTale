import type { AiPresetRecord, AiPresetRepository } from '@ticktale/accounts';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

function toRecord({ capabilities, docsUrl, rowVersion: _version, ...row }: typeof schema.aiPresets.$inferSelect): AiPresetRecord {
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
    async findVersioned(id) {
      const [row] = await database.select().from(table).where(eq(table.id, id));
      return row && { record: toRecord(row), rowVersion: row.rowVersion };
    },
    async patch(id, expected, patch, at) {
      const revision = patch.cleanup ? sql`${table.revision} + 1`
        : patch.baseUrl === undefined ? undefined
          : sql`case when ${table.baseUrl} <> ${patch.baseUrl} then ${table.revision} + 1 else ${table.revision} end`;
      const [row] = await database.update(table).set({
        name: patch.name, baseUrl: patch.baseUrl, docsUrl: patch.docsUrl, capabilities: patch.capabilities,
        disabledAt: patch.disabledAt, revision, rowVersion: sql`${table.rowVersion} + 1`,
        updatedAt: sql`greatest(${table.updatedAt}, ${at})`,
      }).where(and(eq(table.id, id), eq(table.rowVersion, expected))).returning();
      return row && toRecord(row);
    },
    async delete(id, expected) {
      const [row] = await database.delete(table).where(and(eq(table.id, id), eq(table.rowVersion, expected))).returning();
      return row && toRecord(row);
    },
  };
}
