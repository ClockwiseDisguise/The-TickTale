import type { AvatarFrameRecord, AvatarFrameRepository } from '@ticktale/accounts';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';
import { createPostgresAssetRepository } from './asset-repository.js';

/** 账号引用由 accounts.avatar_frame_id 外键兜底；本仓库只维护素材本体。 */
export function createPostgresAvatarFrameRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AvatarFrameRepository {
  return createPostgresAssetRepository<TResult, AvatarFrameRecord>(database, schema.avatarFrames, (record) => ({
    name: record.name,
    image: record.image,
    version: record.version,
    updatedAt: record.updatedAt,
    disabledAt: record.disabledAt,
  }));
}
