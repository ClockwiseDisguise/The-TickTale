import type { AccountId, Alignment, GameId, JournalEntry, RoleId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

/**
 * 每局共享一份的终局记录。账号战绩只保存指向这里的引用，引用全部消失后
 * 由仓库删除本行；胜方与结束时间因此不需要按玩家重复存储。
 */
export const gameRecords = pgTable('game_records', {
  gameId: text('game_id').$type<GameId>().primaryKey(),
  winner: text('winner', { enum: ['good', 'evil'] }).$type<Alignment>().notNull(),
  endedAt: bigint('ended_at', { mode: 'number' }).notNull(),
}, (table) => [
  check('game_records_winner_valid', sql`${table.winner} in ('good', 'evil')`),
  check('game_records_ended_at_safe', sql`${table.endedAt} between 0 and 9007199254740991`),
]);

/**
 * 终局参与者快照。账号引用会被最近窗口裁剪，但详情仍要给出完整名单，
 * 所以在共享对局记录上再存一份；随 game_records 一起回收。
 */
export const gameParticipants = pgTable('game_participants', {
  gameId: text('game_id').$type<GameId>().notNull()
    .references(() => gameRecords.gameId, { onDelete: 'cascade' }),
  seat: integer('seat').notNull(),
  accountId: text('account_id').$type<AccountId>().notNull(),
  displayName: text('display_name').notNull(),
  role: text('role').$type<RoleId>().notNull(),
  alignment: text('alignment', { enum: ['good', 'evil'] }).$type<Alignment>().notNull(),
  won: boolean('won').notNull(),
  alive: boolean('alive').notNull(),
}, (table) => [
  primaryKey({ columns: [table.gameId, table.seat] }),
  check('game_participants_seat_positive', sql`${table.seat} > 0`),
  check('game_participants_display_name_nonempty', sql`length(${table.displayName}) > 0`),
  check('game_participants_role_nonempty', sql`length(${table.role}) > 0`),
  check('game_participants_alignment_valid', sql`${table.alignment} in ('good', 'evil')`),
]);

/**
 * 终局封卷后的完整真相日志，每局每条一行。主键 (game_id, seq) 让回放按游标
 * 直接做范围查询，不再把整局日志读入内存；行随共享对局记录一起回收。
 * 条目保存的是引擎原始事件（含 audience），读取侧按查看者权限决定暴露。
 */
export const gameJournalEntries = pgTable('game_journal_entries', {
  gameId: text('game_id').$type<GameId>().notNull()
    .references(() => gameRecords.gameId, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  entry: jsonb('entry').$type<JournalEntry>().notNull(),
}, (table) => [
  primaryKey({ columns: [table.gameId, table.seq] }),
  check('game_journal_entries_seq_positive', sql`${table.seq} > 0`),
  check('game_journal_entries_entry_object', sql`jsonb_typeof(${table.entry}) = 'object'`),
]);

/**
 * 账号对一局的引用与本人结果。主键 (account_id, game_id) 让终局落库可以
 * 安全重试：同一局重复结束只会保留第一次的身份与胜负，也保证每局每账号
 * 只有一个引用。favorited 只影响保留窗口，不改变记录归属。
 */
export const accountGameResults = pgTable('account_game_results', {
  accountId: text('account_id').$type<AccountId>().notNull(),
  gameId: text('game_id').$type<GameId>().notNull().references(() => gameRecords.gameId),
  role: text('role').$type<RoleId>().notNull(),
  alignment: text('alignment', { enum: ['good', 'evil'] }).$type<Alignment>().notNull(),
  won: boolean('won').notNull(),
  favorited: boolean('favorited').notNull().default(false),
}, (table) => [
  primaryKey({ columns: [table.accountId, table.gameId] }),
  index('account_game_results_game_id_idx').on(table.gameId),
  check('account_game_results_role_nonempty', sql`length(${table.role}) > 0`),
  check('account_game_results_alignment_valid', sql`${table.alignment} in ('good', 'evil')`),
]);

/**
 * 账号累计计数。对局列表会被保留窗口裁剪，但胜率统计不回退；后续的 MVP
 * 局数等按账号累计的指标也应加在这里，而不是从被裁剪的记录反推。
 */
export const accountStats = pgTable('account_stats', {
  accountId: text('account_id').$type<AccountId>().primaryKey(),
  games: integer('games').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  goodGames: integer('good_games').notNull().default(0),
  goodWins: integer('good_wins').notNull().default(0),
  evilGames: integer('evil_games').notNull().default(0),
  evilWins: integer('evil_wins').notNull().default(0),
}, (table) => [
  check('account_stats_games_nonnegative', sql`${table.games} >= 0`),
  check('account_stats_wins_valid', sql`${table.wins} between 0 and ${table.games}`),
  check('account_stats_good_valid', sql`${table.goodWins} between 0 and ${table.goodGames}`),
  check('account_stats_evil_valid', sql`${table.evilWins} between 0 and ${table.evilGames}`),
]);

/** 按角色累计的场次与胜场；角色 id 只来自引擎的真实角色。 */
export const accountRoleStats = pgTable('account_role_stats', {
  accountId: text('account_id').$type<AccountId>().notNull(),
  role: text('role').$type<RoleId>().notNull(),
  games: integer('games').notNull().default(0),
  wins: integer('wins').notNull().default(0),
}, (table) => [
  primaryKey({ columns: [table.accountId, table.role] }),
  check('account_role_stats_role_nonempty', sql`length(${table.role}) > 0`),
  check('account_role_stats_games_nonnegative', sql`${table.games} >= 0`),
  check('account_role_stats_wins_valid', sql`${table.wins} between 0 and ${table.games}`),
]);
