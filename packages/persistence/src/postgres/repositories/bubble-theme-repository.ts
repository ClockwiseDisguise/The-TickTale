import type { BubbleThemeRecord, BubbleThemeRepository } from '@ticktale/accounts';
import { asc, eq, isNull } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/** 账号引用由 accounts.bubble_theme_id 外键兜底；本仓库只维护素材本体。 */
export function createPostgresBubbleThemeRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): BubbleThemeRepository {
  const table = schema.bubbleThemes;
  return {
    async list(includeDisabled) {
      const rows = includeDisabled
        ? await database.select().from(table).orderBy(asc(table.createdAt), asc(table.id))
        : await database.select().from(table)
          .where(isNull(table.disabledAt))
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
    async update(record: BubbleThemeRecord) {
      await database.update(table)
        .set({
          name: record.name,
          image: record.image,
          version: record.version,
          width: record.width,
          height: record.height,
          sliceTop: record.sliceTop,
          sliceRight: record.sliceRight,
          sliceBottom: record.sliceBottom,
          sliceLeft: record.sliceLeft,
          scaleBp: record.scaleBp,
          textColor: record.textColor,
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