import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, text, varchar } from 'drizzle-orm/pg-core';
import { assetTableChecks } from './asset-constraints.js';

/** 管理员维护的牌背素材；账号与房间成员只引用 id。 */
export const cardBacks = pgTable('card_backs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** 规范化 Data URL；只收 PNG / WebP。 */
  image: text('image').notNull(),
  /** 图片内容摘要；换图即换 URL，缓存失效靠 URL 变化。 */
  version: varchar('version', { length: 16 }).notNull(),
  /** 源图像素尺寸：由服务端解析文件头得到，供发牌动画等比显示。 */
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  /** 非空表示停用：不再可新选，已冻结的成员仍可渲染。 */
  disabledAt: bigint('disabled_at', { mode: 'number' }),
}, (table) => assetTableChecks('card_backs', table, ['png', 'webp'], [
  check('card_backs_dimensions_positive', sql`${table.width} > 0 and ${table.height} > 0`),
]));
