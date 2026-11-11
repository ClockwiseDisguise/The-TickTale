import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

/** 每个账号一组 AI 模型凭据；payload 是 accounts 层加密后的条目 JSON。 */
export const accountAiSettings = pgTable('account_ai_settings', {
  accountId: text('account_id').$type<AccountId>().primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  payload: text('payload').notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (table) => [
  check('account_ai_settings_payload_nonempty', sql`length(${table.payload}) > 0`),
  check('account_ai_settings_updated_at_safe', sql`${table.updatedAt} between 0 and 9007199254740991`),
]);
