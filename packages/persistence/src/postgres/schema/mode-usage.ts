import { bigint, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import type { UsageMetric } from '../../mode-usage.js';
import type { GuestGame, GuestMode, GuestVisit } from '../../guest-usage.js';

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
  closed: text('closed').$type<NonNullable<GuestVisit['closed']>>(),
  roomId: text('room_id'),
  scriptName: text('script_name'),
  seatCount: integer('seat_count'),
  phase: text('phase'),
  gameId: text('game_id'),
}, table => [index('guest_visits_last_seen_idx').on(table.lastSeen)]);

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
}, table => [index('guest_games_archive_idx').on(table.startedAt, table.gameId), index('guest_games_day_idx').on(table.day)]);
