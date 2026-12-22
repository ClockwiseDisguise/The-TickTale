import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, text, varchar } from 'drizzle-orm/pg-core';
import { assetTableChecks } from './asset-constraints.js';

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
}, (table) => assetTableChecks('bubble_themes', table, ['png', 'webp'], [
  check('bubble_themes_dimensions_positive', sql`${table.width} > 0 and ${table.height} > 0`),
  check(
    'bubble_themes_slice_bounds',
    sql`${table.sliceTop} >= 0 and ${table.sliceRight} >= 0 and ${table.sliceBottom} >= 0 and ${table.sliceLeft} >= 0
      and ${table.sliceLeft} + ${table.sliceRight} < ${table.width}
      and ${table.sliceTop} + ${table.sliceBottom} < ${table.height}`,
  ),
  check('bubble_themes_scale_positive', sql`${table.scaleBp} > 0`),
  check('bubble_themes_text_color_format', sql`${table.textColor} ~ '^#[0-9a-f]{6}$'`),
]));
