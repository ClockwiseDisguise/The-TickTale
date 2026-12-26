import type { AiModelCapabilities } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, jsonb, pgTable, text } from 'drizzle-orm/pg-core';

/** 管理员维护的 AI API 地址预设；账号配置只引用 id，不直接保存地址。 */
export const aiPresets = pgTable('ai_presets', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  /** NULL 表示管理员未填写 API 文档链接。 */
  docsUrl: text('docs_url'),
  /** NULL 表示管理员尚未声明能力；不按地址或模型推断默认配置。 */
  capabilities: jsonb('capabilities').$type<AiModelCapabilities>(),
  /** 地址修订号：baseUrl 变更或管理员主动清理凭据时递增。 */
  revision: bigint('revision', { mode: 'number' }).notNull(),
  rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  /** 非空表示已禁用：不再出现在可选列表，重新启用后清空。 */
  disabledAt: bigint('disabled_at', { mode: 'number' }),
}, (table) => [
  check('ai_presets_id_format', sql`${table.id} ~ '^[A-Za-z0-9_-]{1,64}$'`),
  check('ai_presets_name_length', sql`char_length(${table.name}) between 1 and 60`),
  check('ai_presets_base_url_length', sql`char_length(${table.baseUrl}) between 1 and 2048`),
  check('ai_presets_docs_url_length', sql`${table.docsUrl} is null or char_length(${table.docsUrl}) between 1 and 2048`),
  check('ai_presets_revision_safe', sql`${table.revision} between 1 and 9007199254740991`),
  check('ai_presets_row_version_safe', sql`${table.rowVersion} between 1 and 9007199254740991`),
  check('ai_presets_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check('ai_presets_updated_at_safe', sql`${table.updatedAt} between ${table.createdAt} and 9007199254740991`),
  check(
    'ai_presets_disabled_at_safe',
    sql`${table.disabledAt} is null or ${table.disabledAt} between ${table.createdAt} and 9007199254740991`,
  ),
]);
