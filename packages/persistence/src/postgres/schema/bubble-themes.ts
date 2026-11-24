import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, text, varchar } from 'drizzle-orm/pg-core';

/** 管理员维护的聊天气泡主题素材；账号与房间成员只引用 id。 */
export const bubbleThemes = pgTable('bubble_themes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** 规范化 Data URL；只收带透明的 PNG 或 WebP。 */
  image: text('image').notNull(),
  /** 图片内容摘要；换图即换 URL，缓存失效靠 URL 变化。 */
  version: varchar('version', { length: 16 }).notNull(),
  /** 源图像素尺寸：由服务端解析文件头得到，用于最小气泡尺寸与切片校验。 */
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  /** border-image-slice 四条切线，源图坐标。 */
  sliceTop: integer('slice_top').notNull(),
  sliceRight: integer('slice_right').notNull(),
  sliceBottom: integer('slice_bottom').notNull(),
  sliceLeft: integer('slice_left').notNull(),
  /** 渲染缩放，整数千分比（620 = 0.62）。 */
  scaleBp: integer('scale_bp').notNull(),
  /** 文字色 #rrggbb；白底/蓝底素材的文字色不同。 */
  textColor: varchar('text_color', { length: 7 }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  /** 非空表示停用：不再可新选，已冻结的成员仍可渲染。 */
  disabledAt: bigint('disabled_at', { mode: 'number' }),
}, (table) => [
  check('bubble_themes_id_format', sql`${table.id} ~ '^[A-Za-z0-9_-]{1,128}$'`),
  check('bubble_themes_name_length', sql`char_length(${table.name}) between 1 and 24`),
  check('bubble_themes_image_format', sql`${table.image} ~ ('^data:image/(png|webp)' || chr(59) || 'base64,[A-Za-z0-9+/]+={0,2}$') and char_length(${table.image}) <= 2800000`),
  check('bubble_themes_version_format', sql`${table.version} ~ '^[0-9a-f]{16}$'`),
  check('bubble_themes_dimensions_positive', sql`${table.width} > 0 and ${table.height} > 0`),
  check(
    'bubble_themes_slice_bounds',
    sql`${table.sliceTop} >= 0 and ${table.sliceRight} >= 0 and ${table.sliceBottom} >= 0 and ${table.sliceLeft} >= 0
      and ${table.sliceLeft} + ${table.sliceRight} < ${table.width}
      and ${table.sliceTop} + ${table.sliceBottom} < ${table.height}`,
  ),
  check('bubble_themes_scale_positive', sql`${table.scaleBp} > 0`),
  check('bubble_themes_text_color_format', sql`${table.textColor} ~ '^#[0-9a-f]{6}$'`),
  check('bubble_themes_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check('bubble_themes_updated_at_safe', sql`${table.updatedAt} between ${table.createdAt} and 9007199254740991`),
  check(
    'bubble_themes_disabled_at_safe',
    sql`${table.disabledAt} is null or ${table.disabledAt} between ${table.createdAt} and 9007199254740991`,
  ),
]);