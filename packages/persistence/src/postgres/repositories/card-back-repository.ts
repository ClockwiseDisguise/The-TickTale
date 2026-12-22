import type { CardBackRecord, CardBackRepository } from '@ticktale/accounts';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';
import { createPostgresAssetRepository } from './asset-repository.js';

/** 账号引用由 accounts.card_back_id 外键兜底；本仓库只维护素材本体。 */
export function createPostgresCardBackRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): CardBackRepository {
  return createPostgresAssetRepository<TResult, CardBackRecord>(database, schema.cardBacks, (record) => ({
    name: record.name,
    image: record.image,
    version: record.version,
    width: record.width,
    height: record.height,
    updatedAt: record.updatedAt,
    disabledAt: record.disabledAt,
  }));
}
