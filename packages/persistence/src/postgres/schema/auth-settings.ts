import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, pgTable, text } from 'drizzle-orm/pg-core';

export const authSettings = pgTable('auth_settings', {
  id: text('id').primaryKey(),
  captchaEnabled: boolean('captcha_enabled').notNull().default(true),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  updatedBy: text('updated_by').$type<AccountId>().notNull(),
}, (table) => [
  check('auth_settings_id_singleton', sql`${table.id} = 'default'`),
  check('auth_settings_updated_at_safe', sql`${table.updatedAt} between 0 and 9007199254740991`),
]);
