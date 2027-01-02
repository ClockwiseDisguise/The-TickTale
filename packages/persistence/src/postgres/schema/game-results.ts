import type { GameDeal, GameArchiveEventPayload, GameArchiveRoster, GameArchiveSource, GameArchiveStatus, GameArchiveStoryteller, GameInterruptionReason } from '@ticktale/accounts';
import type { AccountId, Alignment, GameId, JournalEntry, RoleId, RoomId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, unique } from 'drizzle-orm/pg-core';

/** 正式开始的独立档案，账号窗口和收藏引用不决定其保留。 */
export const gameRecords = pgTable('game_records', {
  gameId: text('game_id').$type<GameId>().primaryKey(),
  winner: text('winner', { enum: ['good', 'evil'] }).$type<Alignment>(),
  endedAt: bigint('ended_at', { mode: 'number' }),
  roomId: text('room_id').$type<RoomId>(),
  title: text('title'),
  starterDisplayName: text('starter_display_name'),
  starterUsername: text('starter_username'),
  source: text('source').$type<GameArchiveSource>().notNull().default('result'),
  startedAt: bigint('started_at', { mode: 'number' }),
  status: text('status').$type<GameArchiveStatus>().notNull().default('finished'),
  interruptionReason: text('interruption_reason').$type<GameInterruptionReason>(),
  roster: text('roster').$type<GameArchiveRoster>().notNull().default('human'),
  storytellerType: text('storyteller_type').$type<GameArchiveStoryteller>().notNull().default('unknown'),
  revealed: boolean('revealed').notNull().default(false),
  incomplete: boolean('incomplete').notNull().default(false),
  statsRecorded: boolean('stats_recorded').notNull().default(false),
  deal: jsonb('deal').$type<GameDeal>(),
  progress: text('progress'),
  guestArchive: boolean('guest_archive').notNull().default(false),
}, (table) => [
  index('game_records_guest_codes_idx').using('gin', sql`(${table.deal}->'guest'->'codes')`).where(sql`${table.guestArchive}`),
  index('game_records_guest_expiry_idx').on(table.endedAt).where(sql`${table.guestArchive}`),
  check('game_records_winner_valid', sql`${table.winner} in ('good', 'evil')`),
  check('game_records_ended_at_safe', sql`${table.endedAt} between 0 and 9007199254740991`),
  check('game_records_started_at_safe', sql`${table.startedAt} between 0 and 9007199254740991`),
  check('game_records_source_valid', sql`${table.source} in ('room', 'simulation', 'live-storytelling', 'result')`),
  index('game_records_started_idx').on(table.startedAt),
  check('game_records_status_valid', sql`${table.status} in ('running', 'finished', 'interrupted')`),
  check('game_records_interruption_reason_valid', sql`${table.interruptionReason} is null or
    (${table.status} = 'interrupted' and ${table.interruptionReason} in
      ('guest-exit', 'guest-expired', 'restart', 'save-switch', 'save-delete', 'server-restart', 'error'))`),
  check('game_records_roster_valid', sql`${table.roster} in ('human', 'mixed', 'ai')`),
  check('game_records_storyteller_type_valid', sql`${table.storytellerType} in ('human', 'ai', 'unknown')`),
  check('game_records_revealed_finished', sql`not ${table.revealed} or ${table.status} = 'finished'`),
  index('game_records_archive_order_idx').on(sql`coalesce(${table.startedAt}, ${table.endedAt}, 0) desc`, sql`${table.gameId} collate "C" desc`),
]);

/** 人类玩家、说书人与虚拟 AI 的固定参与关系。 */
export const gameArchiveParticipants = pgTable('game_archive_participants', {
  gameId: text('game_id').$type<GameId>().notNull().references(() => gameRecords.gameId, { onDelete: 'cascade' }),
  actorId: text('actor_id').notNull(),
  kind: text('kind', { enum: ['player', 'storyteller', 'controller'] }).notNull(),
  actorType: text('actor_type', { enum: ['human', 'ai', 'simulated'] }).notNull(),
  accountId: text('account_id').$type<AccountId>(),
  seat: integer('seat'),
  displayName: text('display_name'),
  role: text('role').$type<RoleId>(),
  alignment: text('alignment').$type<Alignment>(),
  won: boolean('won'),
  alive: boolean('alive'),
  confirmedFields: integer('confirmed_fields').notNull().default(0),
}, (table) => [
  primaryKey({ columns: [table.gameId, table.actorId] }),
  unique('game_archive_participants_game_seat_unique').on(table.gameId, table.seat),
  index('game_archive_participants_account_game_idx').on(table.accountId, table.gameId),
  check('game_archive_participants_kind_valid', sql`${table.kind} in ('player', 'storyteller', 'controller')`),
  check('game_archive_participants_account_valid', sql`(${table.actorType} = 'ai' and ${table.accountId} is null)
    or (${table.actorType} = 'human' and ${table.accountId} is not null)
    or (${table.actorType} = 'simulated' and ${table.accountId} is null and ${table.kind} = 'player' and ${table.seat} is not null)`),
  check('game_archive_participants_seat_valid', sql`${table.seat} is null or (${table.kind} = 'player' and ${table.seat} > 0)`),
  check('game_archive_participants_alignment_valid', sql`${table.alignment} in ('good', 'evil')`),
  check('game_archive_participants_confirmed_fields_valid', sql`${table.confirmedFields} between 0 and 15`),
]);

/** 保留旧 JSON 对象；含 PostgreSQL JSONB 无法表示的字符时保存一层可逆 JSON 文本。 */
export type StoredEventPayload = GameArchiveEventPayload | { archiveJson: string };

export function storeEventPayload(payload: GameArchiveEventPayload): StoredEventPayload {
  const serialized = JSON.stringify(payload);
  return /\\u(?:0000|d[89a-f][0-9a-f]{2})/i.test(serialized) ? { archiveJson: serialized } : payload;
}

export function readEventPayload(payload: StoredEventPayload): GameArchiveEventPayload {
  return 'archiveJson' in payload ? JSON.parse(payload.archiveJson) as GameArchiveEventPayload : payload;
}

/** 完整事件与实际公开/送达的投影；普通读取只选择对其可见的一份。 */
export const gameArchiveEvents = pgTable('game_archive_events', {
  gameId: text('game_id').$type<GameId>().notNull().references(() => gameRecords.gameId, { onDelete: 'cascade' }),
  id: text('id').notNull(),
  order: bigint('event_order', { mode: 'number' }).notNull(),
  payload: jsonb('payload').$type<StoredEventPayload>().notNull(),
  publicPayload: jsonb('public_payload').$type<StoredEventPayload>(),
  deliveries: jsonb('deliveries').$type<Record<string, StoredEventPayload>>().notNull().default({}),
}, (table) => [
  primaryKey({ columns: [table.gameId, table.id] }),
  unique('game_archive_events_game_order_unique').on(table.gameId, table.order),
  check('game_archive_events_order_safe', sql`${table.order} between 1 and 9007199254740991`),
  check('game_archive_events_payload_object', sql`jsonb_typeof(${table.payload}) = 'object'`),
  check('game_archive_events_deliveries_object', sql`jsonb_typeof(${table.deliveries}) = 'object'`),
]);

/** 每个参与账号只为首次看到的事件分配连续位置。投影正文仍由事件表共享。 */
export const gameArchiveEventViews = pgTable('game_archive_event_views', {
  gameId: text('game_id').$type<GameId>().notNull(),
  accountId: text('account_id').$type<AccountId>().notNull(),
  order: bigint('view_order', { mode: 'number' }).notNull(),
  eventId: text('event_id').notNull(),
  isPublic: boolean('is_public').notNull(),
}, (table) => [
  primaryKey({ columns: [table.gameId, table.accountId, table.order] }),
  unique('game_archive_event_views_seen_unique').on(table.gameId, table.accountId, table.eventId),
  foreignKey({
    name: 'game_archive_event_views_event_fk',
    columns: [table.gameId, table.eventId],
    foreignColumns: [gameArchiveEvents.gameId, gameArchiveEvents.id],
  }).onDelete('cascade'),
  check('game_archive_event_views_order_safe', sql`${table.order} between 1 and 9007199254740991`),
]);

/**
 * 终局参与者快照。账号引用会被最近窗口裁剪，但详情仍要给出完整名单，
 * 所以在共享对局记录上再存一份。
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
 * 直接做范围查询，不再把整局日志读入内存。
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
