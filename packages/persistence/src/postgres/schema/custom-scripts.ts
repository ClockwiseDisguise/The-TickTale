import type { AccountId, RoleId } from '@ticktale/core';
import type { ReportReason, ScriptOrigin, ScriptPublication, ScriptSnapshot } from '@ticktale/accounts';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

const SAFE_INTEGER = sql`9007199254740991`;

/** 每个账号一行，数组保留用户排序。没有行时由服务层提供默认偏好。 */
export const accountScriptPreferences = pgTable('account_script_preferences', {
  accountId: text('account_id').$type<AccountId>().primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  favorites: text('favorites').array().notNull(),
  pinned: text('pinned').array().notNull(),
}, (table) => [
  check('account_script_preferences_pins', sql`cardinality(${table.pinned}) <= 6 and ${table.pinned} <@ ${table.favorites}`),
]);

/**
 * 账号编排的自定义剧本本体。内容只存一份，账号通过 custom_script_refs 持有
 * 指针；引用归零时物理删除。内置剧本仍由代码定义，不写入此表。
 */
export const customScripts = pgTable('custom_scripts', {
  origin: jsonb('origin').$type<ScriptOrigin>(),
  id: text('id').primaryKey(),
  creatorAccountId: text('creator_account_id').$type<AccountId>().notNull(),
  name: text('name').notNull(),
  roles: jsonb('roles').$type<RoleId[]>().notNull(),
  minPlayers: integer('min_players').notNull(),
  maxPlayers: integer('max_players').notNull(),
  derivedFromId: text('derived_from_id'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (table) => [
  index('custom_scripts_creator_idx').on(table.creatorAccountId),
  check('custom_scripts_name_length', sql`char_length(${table.name}) between 1 and 64`),
  check('custom_scripts_roles_array', sql`jsonb_typeof(${table.roles}) = 'array' and jsonb_array_length(${table.roles}) between 1 and 100`),
  check('custom_scripts_min_players', sql`${table.minPlayers} between 5 and 15`),
  check('custom_scripts_max_players', sql`${table.maxPlayers} between 5 and 15 and ${table.minPlayers} <= ${table.maxPlayers}`),
  check('custom_scripts_created_at_safe', sql`${table.createdAt} between 0 and ${SAFE_INTEGER}`),
  check('custom_scripts_updated_at_safe', sql`${table.updatedAt} between ${table.createdAt} and ${SAFE_INTEGER}`),
]);

/**
 * 账号对剧本的指针。主键保证同一账号对同一剧本只有一条引用，重复导入幂等；
 * 所有引用等价，没有所有者身份。账号删除不在本期范围，故不建外键。
 */
export const customScriptRefs = pgTable('custom_script_refs', {
  scriptId: text('script_id').notNull().references(() => customScripts.id, { onDelete: 'cascade' }),
  accountId: text('account_id').$type<AccountId>().notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.scriptId, table.accountId] }),
  index('custom_script_refs_account_created_idx').on(table.accountId, table.createdAt),
  check('custom_script_refs_created_at_safe', sql`${table.createdAt} between 0 and ${SAFE_INTEGER}`),
]);

/** 原稿可能早于公开版删除。sourceId 只在发布者自己的库中关联，不设级联删除。 */
export const scriptPublications = pgTable('script_publications', {
  id: text('id').primaryKey(),
  publisherId: text('publisher_id').$type<AccountId>().notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  sourceId: text('source_id').notNull(),
  snapshot: jsonb('snapshot').$type<ScriptSnapshot>().notNull(),
  description: text('description').notNull(),
  revision: integer('revision').notNull(),
  status: text('status').$type<ScriptPublication['status']>().notNull(),
  publishedAt: bigint('published_at', { mode: 'number' }).notNull(),
}, t => [
  uniqueIndex('script_publications_source').on(t.publisherId, t.sourceId),
  index('script_publications_time').on(t.status, t.publishedAt, t.id),
  check('script_publications_status', sql`${t.status} in ('published', 'withdrawn', 'removed') and ${t.revision} > 0`),
]);

/** 收录人数跨版本去重，与用户手上是否还留着某一版分开计算。 */
export const scriptPoolActivity = pgTable('script_pool_activity', {
  publicationId: text('publication_id').notNull().references(() => scriptPublications.id, { onDelete: 'cascade' }),
  accountId: text('account_id').$type<AccountId>().notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  collected: boolean('collected').notNull().default(false),
  report: text('report').$type<ReportReason>(),
}, t => [primaryKey({ columns: [t.publicationId, t.accountId] })]);
