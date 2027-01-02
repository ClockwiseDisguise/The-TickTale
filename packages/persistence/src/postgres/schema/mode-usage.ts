import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import type { UsageMetric } from '../../mode-usage.js';
import type { GuestMode, GuestVisit } from '../../guest-usage.js';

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
  operated: boolean('operated').default(false).notNull(),
}, table => [primaryKey({ columns: [table.day, table.code] }), index('guest_entries_code_idx').on(table.code)]);

export const usageNetworks = pgTable('usage_networks', {
  day: text('day').notNull(),
  mode: text('mode').$type<GuestMode>().notNull(),
  subject: text('subject').notNull(),
  network: text('network').notNull(),
  masked: text('masked').notNull(),
  at: bigint('at', { mode: 'number' }).notNull(),
}, table => [
  primaryKey({ columns: [table.day, table.mode, table.subject, table.network] }),
  index('usage_networks_network_day_idx').on(table.network, table.day),
  index('usage_networks_subject_day_idx').on(table.subject, table.day),
  index('usage_networks_at_idx').on(table.at),
]);

export const usageKeys = pgTable('usage_keys', {
  name: text('name').primaryKey(),
  value: text('value').notNull(),
});
