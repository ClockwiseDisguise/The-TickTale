import type { AccountId, RoleId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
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
