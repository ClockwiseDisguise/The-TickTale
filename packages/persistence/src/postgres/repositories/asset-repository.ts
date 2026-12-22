import type { AssetRecordBase, AssetRepository } from '@ticktale/accounts';
import { asc, eq, isNull } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

type AssetTable = typeof schema.avatarFrames | typeof schema.bubbleThemes | typeof schema.cardBacks;

/**
 * 三种装扮素材表的公共读写实现：列映射与素材专属列由调用方通过 updateValues 提供。
 * 运行时始终操作传入的实际表对象，类型上收窄为公共列完全一致的头像框表。
 */
export function createPostgresAssetRepository<TResult extends PgQueryResultHKT, TRecord extends AssetRecordBase>(
  database: PgDatabase<TResult, typeof schema>,
  table: AssetTable,
  updateValues: (record: TRecord) => Record<string, unknown>,
): AssetRepository<TRecord> {
  const assetTable = table as typeof schema.avatarFrames;
  return {
    async list(includeDisabled) {
      const rows = includeDisabled
        ? await database.select().from(assetTable).orderBy(asc(assetTable.createdAt), asc(assetTable.id))
        : await database.select().from(assetTable)
          .where(isNull(assetTable.disabledAt))
          .orderBy(asc(assetTable.createdAt), asc(assetTable.id));
      return rows.map((row) => ({ ...row })) as unknown as TRecord[];
    },
    async find(id) {
      const rows = await database.select().from(assetTable).where(eq(assetTable.id, id)).limit(1);
      return rows[0] && ({ ...rows[0] } as unknown as TRecord);
    },
    async insert(record) {
      await database.insert(assetTable).values(record as unknown as typeof assetTable.$inferInsert);
    },
    async update(record) {
      await database.update(assetTable)
        .set(updateValues(record) as unknown as Partial<typeof assetTable.$inferInsert>)
        .where(eq(assetTable.id, record.id));
    },
    async delete(id) {
      await database.delete(assetTable).where(eq(assetTable.id, id));
    },
  };
}
