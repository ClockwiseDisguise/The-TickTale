import type { CardBackRecord, CardBackRepository } from '@ticktale/accounts';
import { asc, eq, isNull } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/** 账号引用由 accounts.card_back_id 外键兜底；本仓库只维护素材本体。 */
export function createPostgresCardBackRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): CardBackRepository {
  const table = schema.cardBacks;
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
    async update(record: CardBackRecord) {
      await database.update(table)
        .set({
          name: record.name,
          image: record.image,
          version: record.version,
          width: record.width,
          height: record.height,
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
