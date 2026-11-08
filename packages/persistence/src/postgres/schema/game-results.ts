import type { AccountId, Alignment, RoleId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

/**
 * 每个账号每局的最终战绩账本。主键 (account_id, game_id) 让终局落库可以
 * 安全重试：同一局重复结束只会保留第一次的身份与胜负。
 * 胜率不在这里维护，读取时按 align/role 聚合。
 */
export const accountGameResults = pgTable('account_game_results', {
  accountId: text('account_id').$type<AccountId>().notNull(),
  gameId: text('game_id').notNull(),
  role: text('role').$type<RoleId>().notNull(),
  alignment: text('alignment', { enum: ['good', 'evil'] }).$type<Alignment>().notNull(),
  won: boolean('won').notNull(),
  playedAt: bigint('played_at', { mode: 'number' }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.accountId, table.gameId] }),
  check('account_game_results_role_nonempty', sql`length(${table.role}) > 0`),
  check('account_game_results_alignment_valid', sql`${table.alignment} in ('good', 'evil')`),
  check('account_game_results_played_at_safe', sql`${table.playedAt} between 0 and 9007199254740991`),
]);
