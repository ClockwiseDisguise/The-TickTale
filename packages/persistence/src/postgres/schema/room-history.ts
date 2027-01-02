import type { GameId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { gameRecords } from './game-results.js';

/** 房号可复用，跨进程以独立实例键关联。只持久化管理摘要和检索用昵称。 */
export const roomHistory = pgTable('room_history', {
  instanceId: text('instance_id').primaryKey(),
  roomId: text('room_id').notNull(),
  status: text('status', { enum: ['active', 'closed', 'interrupted', 'archived'] }).notNull(),
  title: text('title'),
  hostDisplayName: text('host_display_name'),
  starterDisplayName: text('starter_display_name'),
  scriptName: text('script_name'),
  seatCount: integer('seat_count'),
  peakMembers: integer('peak_members'),
  peakGuests: integer('peak_guests'),
  peakAi: integer('peak_ai'),
  hasGuests: boolean('has_guests').notNull(),
  mixed: boolean('mixed'),
  hasAi: boolean('has_ai').notNull(),
  search: text('search').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }),
  closedAt: bigint('closed_at', { mode: 'number' }),
  lastSeen: bigint('last_seen', { mode: 'number' }),
}, table => [
  check('room_history_status_valid', sql`${table.status} in ('active', 'closed', 'interrupted', 'archived')`),
  index('room_history_order_idx').on(sql`${table.lastSeen} desc nulls last`, table.instanceId),
  index('room_history_guest_expiry_idx').on(table.lastSeen).where(sql`${table.hasGuests}`),
]);

export const roomGames = pgTable('room_games', {
  gameId: text('game_id').$type<GameId>().primaryKey().references(() => gameRecords.gameId, { onDelete: 'cascade' }),
  instanceId: text('instance_id').notNull().references(() => roomHistory.instanceId, { onDelete: 'cascade' }),
  ordinal: integer('ordinal').notNull(),
}, table => [index('room_games_instance_idx').on(table.instanceId, table.ordinal)]);
