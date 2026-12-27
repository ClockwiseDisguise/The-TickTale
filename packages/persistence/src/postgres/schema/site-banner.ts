import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text } from 'drizzle-orm/pg-core';

export const siteBanner = pgTable('site_banner', {
  id: text('id').primaryKey(),
  content: text('content').notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  updatedBy: text('updated_by').$type<AccountId>().notNull(),
}, table => [check('site_banner_singleton', sql`${table.id} = 'default'`)]);
