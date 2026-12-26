import { sql } from 'drizzle-orm';
import { bigint, boolean, check, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import type { StorySave } from '../../story-save.js';

export const storyDemoHints = pgTable('story_demo_hints', {
  ownerId: text('owner_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
});

export const storySaves = pgTable('story_saves', {
  ownerId: text('owner_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  id: text('id').notNull(),
  name: text('name').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  version: integer('version').notNull(),
  finished: boolean('finished').notNull(),
  data: jsonb('data').notNull(),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.id] }),
  check('story_saves_version_positive', sql`${table.version} > 0`),
  check('story_saves_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check('story_saves_updated_at_safe', sql`${table.updatedAt} between ${table.createdAt} and 9007199254740991`),
]);

export const guestStorySaves = pgTable('guest_story_saves', {
  key: text('token_hash').primaryKey(),
  ownerId: text('owner_id').notNull(),
  code: text('code').notNull(),
  lastSeen: bigint('last_seen', { mode: 'number' }).notNull(),
  save: jsonb('save').$type<StorySave>().notNull(),
  lock: jsonb('handoff_lock'),
  gameId: text('game_id').generatedAlwaysAs(sql`save #>> '{data,gameId}'`).notNull(),
  version: integer('version').generatedAlwaysAs(sql`(save->>'version')::integer`).notNull(),
  finished: boolean('finished').generatedAlwaysAs(sql`(save->>'finished')::boolean`).notNull(),
}, (table) => [
  check('guest_story_saves_last_seen_safe', sql`${table.lastSeen} between 0 and 9007199254740991`),
  check('guest_story_saves_version_positive', sql`${table.version} > 0`),
]);
