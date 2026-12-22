import type { BubbleThemeRecord, BubbleThemeRepository } from '@ticktale/accounts';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';
import { createPostgresAssetRepository } from './asset-repository.js';

/** 账号引用由 accounts.bubble_theme_id 外键兜底；本仓库只维护素材本体。 */
export function createPostgresBubbleThemeRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): BubbleThemeRepository {
  return createPostgresAssetRepository<TResult, BubbleThemeRecord>(database, schema.bubbleThemes, (record) => ({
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
  }));
}
