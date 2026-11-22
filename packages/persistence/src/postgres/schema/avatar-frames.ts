import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text, varchar } from 'drizzle-orm/pg-core';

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
}, (table) => [
  check('avatar_frames_id_format', sql`${table.id} ~ '^[A-Za-z0-9_-]{1,128}$'`),
  check('avatar_frames_name_length', sql`char_length(${table.name}) between 1 and 24`),
  check('avatar_frames_image_format', sql`${table.image} ~ ('^data:image/(png|jpeg|gif|webp)' || chr(59) || 'base64,[A-Za-z0-9+/]+={0,2}$') and char_length(${table.image}) <= 2800000`),
  check('avatar_frames_version_format', sql`${table.version} ~ '^[0-9a-f]{16}$'`),
  check('avatar_frames_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check('avatar_frames_updated_at_safe', sql`${table.updatedAt} between ${table.createdAt} and 9007199254740991`),
  check(
    'avatar_frames_disabled_at_safe',
    sql`${table.disabledAt} is null or ${table.disabledAt} between ${table.createdAt} and 9007199254740991`,
  ),
]);
