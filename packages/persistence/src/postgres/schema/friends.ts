import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * 无向好友关系只存一条：账号 id 字典序较小者放 account_low。双方读同一行，
 * 上限按“任一方向”计数。id 是 ASCII（UUID），JS 与 PostgreSQL 的字典序一致。
 */
export const friendships = pgTable('friendships', {
  accountLow: text('account_low').$type<AccountId>().notNull(),
  accountHigh: text('account_high').$type<AccountId>().notNull(),
  /** account_low 视角对 account_high 的私有备注。 */
  remarkLow: text('remark_low'),
  /** account_high 视角对 account_low 的私有备注。 */
  remarkHigh: text('remark_high'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.accountLow, table.accountHigh] }),
  index('friendships_account_high_idx').on(table.accountHigh),
  check('friendships_pair_order', sql`${table.accountLow} < ${table.accountHigh}`),
  check('friendships_remark_low_length', sql`${table.remarkLow} is null or char_length(${table.remarkLow}) between 1 and 24`),
  check('friendships_remark_high_length', sql`${table.remarkHigh} is null or char_length(${table.remarkHigh}) between 1 and 24`),
  check('friendships_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
]);

/**
 * 待处理申请按“账号对”唯一：无论谁发起、方向如何，同一对账号最多一条。
 * 唯一约束负责并发判重，不依赖先查再写。
 */
export const friendRequests = pgTable('friend_requests', {
  id: text('id').primaryKey(),
  accountLow: text('account_low').$type<AccountId>().notNull(),
  accountHigh: text('account_high').$type<AccountId>().notNull(),
  fromId: text('from_id').$type<AccountId>().notNull(),
  toId: text('to_id').$type<AccountId>().notNull(),
  message: text('message'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
}, (table) => [
  uniqueIndex('friend_requests_pair_idx').on(table.accountLow, table.accountHigh),
  index('friend_requests_from_idx').on(table.fromId),
  index('friend_requests_to_idx').on(table.toId),
  check('friend_requests_pair_order', sql`${table.accountLow} < ${table.accountHigh}`),
  check(
    'friend_requests_direction',
    sql`(${table.fromId} = ${table.accountLow} and ${table.toId} = ${table.accountHigh}) or (${table.fromId} = ${table.accountHigh} and ${table.toId} = ${table.accountLow})`,
  ),
  check('friend_requests_message_length', sql`${table.message} is null or char_length(${table.message}) between 1 and 80`),
  check('friend_requests_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
]);
