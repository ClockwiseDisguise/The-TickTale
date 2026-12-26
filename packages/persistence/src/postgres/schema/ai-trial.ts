import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { aiPresets } from './ai-presets.js';

export const aiTrialConfig = pgTable('ai_trial_config', {
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  presetId: text('preset_id').references(() => aiPresets.id, { onDelete: 'set null' }),
  presetRevision: integer('preset_revision').notNull().default(1),
  model: text('model').notNull().default(''),
  encryptedKey: text('encrypted_key'),
  thinking: text('thinking').$type<'auto' | 'enabled' | 'disabled'>().notNull().default('auto'),
  reasoningEffort: text('reasoning_effort').$type<'auto' | 'low' | 'high' | 'max'>().notNull().default('auto'),
  maxTokens: integer('max_tokens'),
  defaultAccountQuota: integer('default_account_quota').notNull().default(250),
  dailySiteLimit: integer('daily_site_limit').notNull().default(3000),
  maxAiSeats: integer('max_ai_seats').notNull().default(0),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (table) => [
  check('ai_trial_config_id_singleton', sql`${table.id} = 'default'`),
  check('ai_trial_config_thinking_valid', sql`${table.thinking} in ('auto', 'enabled', 'disabled')`),
  check('ai_trial_config_effort_valid', sql`${table.reasoningEffort} in ('auto', 'low', 'high', 'max')`),
  check('ai_trial_config_quotas_nonneg', sql`${table.defaultAccountQuota} >= 0 and ${table.dailySiteLimit} >= 0 and ${table.maxAiSeats} >= 0`),
  check('ai_trial_config_updated_at_safe', sql`${table.updatedAt} between 0 and 9007199254740991`),
]);

export const accountAiTrialUsage = pgTable('account_ai_trial_usage', {
  accountId: text('account_id').$type<AccountId>().primaryKey()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  mode: text('mode').$type<'auto' | 'trial' | 'personal'>().notNull().default('auto'),
  periodKey: text('period_key'),
  usedRequests: integer('used_requests').notNull().default(0),
  bonusRequests: integer('bonus_requests').notNull().default(0),
  disabled: boolean('disabled').notNull().default(false),
  inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
  cachedTokens: bigint('cached_tokens', { mode: 'number' }).notNull().default(0),
  outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (table) => [
  check('account_ai_trial_mode_valid', sql`${table.mode} in ('auto', 'trial', 'personal')`),
  check('account_ai_trial_used_nonneg', sql`${table.usedRequests} >= 0`),
  check('account_ai_trial_updated_at_safe', sql`${table.updatedAt} between 0 and 9007199254740991`),
]);

export const aiTrialDailyUsage = pgTable('ai_trial_daily_usage', {
  periodKey: text('period_key').primaryKey(),
  usedRequests: integer('used_requests').notNull().default(0),
  inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
  cachedTokens: bigint('cached_tokens', { mode: 'number' }).notNull().default(0),
  outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (table) => [
  check('ai_trial_daily_used_nonneg', sql`${table.usedRequests} >= 0`),
  check('ai_trial_daily_updated_at_safe', sql`${table.updatedAt} between 0 and 9007199254740991`),
]);
