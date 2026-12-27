import { sql } from 'drizzle-orm';
import { boolean, integer, jsonb, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';

export const noticeRevisions = pgTable('notice_revisions', {
  id: text('id').notNull(),
  revision: integer('revision').notNull(),
  current: boolean('current').notNull(),
  releaseVersion: text('release_version'),
  document: jsonb('document').notNull(),
}, table => [
  primaryKey({ columns: [table.id, table.revision] }),
  uniqueIndex('notice_current_id').on(table.id).where(sql`${table.current}`),
  uniqueIndex('notice_current_version').on(table.releaseVersion).where(sql`${table.current}`),
]);
