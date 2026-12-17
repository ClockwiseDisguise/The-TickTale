import { sql } from 'drizzle-orm';
import { bigint, boolean, check, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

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
