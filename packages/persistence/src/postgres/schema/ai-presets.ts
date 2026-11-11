import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text } from 'drizzle-orm/pg-core';

/** 管理员维护的 AI API 地址预设；账号配置只引用 id，不直接保存地址。 */
export const aiPresets = pgTable('ai_presets', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  /** 地址修订号：baseUrl 变更或管理员主动清理凭据时递增。 */
  revision: bigint('revision', { mode: 'number' }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  /** 非空表示已归档：既有账号配置仍可解析，但不再出现在可选列表。 */
  archivedAt: bigint('archived_at', { mode: 'number' }),
  /** 非空表示强制失效：预设必然已归档，既有账号配置也不可再解析。 */
  invalidatedAt: bigint('invalidated_at', { mode: 'number' }),
}, (table) => [
  check('ai_presets_id_format', sql`${table.id} ~ '^[A-Za-z0-9_-]{1,64}$'`),
  check('ai_presets_name_length', sql`char_length(${table.name}) between 1 and 60`),
  check('ai_presets_base_url_length', sql`char_length(${table.baseUrl}) between 1 and 2048`),
  check('ai_presets_revision_safe', sql`${table.revision} between 1 and 9007199254740991`),
  check('ai_presets_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check('ai_presets_updated_at_safe', sql`${table.updatedAt} between ${table.createdAt} and 9007199254740991`),
  check(
    'ai_presets_archived_at_safe',
    sql`${table.archivedAt} is null or ${table.archivedAt} between ${table.createdAt} and 9007199254740991`,
  ),
  check(
    'ai_presets_invalidated_at_safe',
    sql`${table.invalidatedAt} is null or (${table.archivedAt} is not null and ${table.invalidatedAt} between ${table.archivedAt} and 9007199254740991)`,
  ),
]);
