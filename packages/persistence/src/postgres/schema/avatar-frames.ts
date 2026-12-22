import { bigint, pgTable, text, varchar } from 'drizzle-orm/pg-core';
import { assetTableChecks } from './asset-constraints.js';

/** 管理员维护的头像框图片素材；账号与房间成员只引用 id。 */
export const avatarFrames = pgTable('avatar_frames', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** 规范化 Data URL，校验规则与账号头像一致。 */
  image: text('image').notNull(),
  /** 图片内容摘要；换图即换 URL，缓存失效靠 URL 变化。 */
  version: varchar('version', { length: 16 }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  /** 非空表示停用：不再可新选，已冻结的成员仍可渲染。 */
  disabledAt: bigint('disabled_at', { mode: 'number' }),
}, (table) => assetTableChecks('avatar_frames', table, ['png', 'jpeg', 'gif', 'webp']));
