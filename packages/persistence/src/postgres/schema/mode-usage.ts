import { sql } from 'drizzle-orm';
import { bigint, bigserial, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import type { UsageMetric } from '../../mode-usage.js';
import type { AdminActivity, GuestGame, GuestMode, GuestVisit } from '../../guest-usage.js';

export const modeUsage = pgTable('mode_usage', {
  day: text('day').notNull(),
  metric: text('metric').$type<UsageMetric>().notNull(),
  total: bigint('total', { mode: 'number' }).notNull(),
}, table => [primaryKey({ columns: [table.day, table.metric] })]);

export const guestVisits = pgTable('guest_visits', {
  code: text('code').primaryKey(),
  mode: text('mode').$type<GuestMode>().notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  lastSeen: bigint('last_seen', { mode: 'number' }).notNull(),
  lastActionAt: bigint('last_action_at', { mode: 'number' }),
  lastAction: text('last_action'),
  closed: text('closed').$type<NonNullable<GuestVisit['closed']>>(),
  roomId: text('room_id'),
  scriptName: text('script_name'),
  seatCount: integer('seat_count'),
  phase: text('phase'),
  gameId: text('game_id'),
}, table => [
  index('guest_visits_last_seen_idx').on(table.lastSeen),
  index('guest_visits_active_idx').on(table.lastActionAt).where(sql`${table.closed} is null`),
]);

export const guestEntries = pgTable('guest_entries', {
  day: text('day').notNull(),
  code: text('code').notNull().references(() => guestVisits.code, { onDelete: 'cascade' }),
  requests: integer('requests').notNull(),
}, table => [primaryKey({ columns: [table.day, table.code] }), index('guest_entries_code_idx').on(table.code)]);

export const guestGames = pgTable('guest_games', {
  gameId: text('game_id').primaryKey(),
  day: text('day').notNull(),
  source: text('source').$type<GuestMode>().notNull(),
  identity: text('identity').$type<GuestGame['identity']>().notNull(),
  codes: text('codes').array().notNull(),
  title: text('title').notNull(),
  roomId: text('room_id'),
  scriptName: text('script_name').notNull(),
  seatCount: integer('seat_count').notNull(),
  starterDisplayName: text('starter_display_name').notNull(),
  roster: text('roster').$type<GuestGame['roster']>().notNull(),
  storytellerType: text('storyteller_type').$type<GuestGame['storytellerType']>().notNull(),
  startedAt: bigint('started_at', { mode: 'number' }).notNull(),
  endedAt: bigint('ended_at', { mode: 'number' }),
  status: text('status').$type<GuestGame['status']>().notNull().default('running'),
  winner: text('winner').$type<NonNullable<GuestGame['winner']>>(),
}, table => [
  index('guest_games_archive_idx').on(table.startedAt, table.gameId),
  index('guest_games_day_idx').on(table.day),
  index('guest_games_room_idx').on(table.roomId, table.startedAt, table.gameId).where(sql`${table.roomId} is not null`),
  index('guest_games_codes_idx').using('gin', sql`lower_guest_codes(${table.codes})`),
]);

export const adminActivity = pgTable('admin_activity', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  at: bigint('at', { mode: 'number' }).notNull(),
  mode: text('mode').$type<GuestMode>().notNull(),
  spaceId: text('space_id').notNull(),
  roomId: text('room_id'),
  gameId: text('game_id'),
  codes: text('codes').array().notNull(),
  actor: text('actor'),
  kind: text('kind').$type<AdminActivity['kind']>().notNull(),
  phase: text('phase').notNull(),
  label: text('label').notNull(),
  title: text('title').notNull(),
  seatCount: integer('seat_count').notNull(),
}, table => [
  index('admin_activity_time_idx').on(table.at, table.id),
  index('admin_activity_space_idx').on(table.spaceId, table.at.desc(), table.id.desc()),
  index('admin_activity_room_idx').on(table.roomId, table.at, table.id).where(sql`${table.roomId} is not null`),
  index('admin_activity_game_idx').on(table.gameId, table.at, table.id).where(sql`${table.gameId} is not null`),
  index('admin_activity_codes_idx').using('gin', sql`lower_guest_codes(${table.codes})`),
]);
