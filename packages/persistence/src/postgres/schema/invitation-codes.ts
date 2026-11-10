import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, text, varchar } from 'drizzle-orm/pg-core';

/** 注册邀请码；code 是 bearer 值，只在管理员后台与注册请求中传输。 */
export const invitationCodes = pgTable('invitation_codes', {
  id: text('id').primaryKey(),
  code: varchar('code', { length: 10 }).notNull().unique(),
  kind: text('kind', { enum: ['usage', 'time', 'permanent'] }).notNull(),
  maxUses: integer('max_uses'),
  usedCount: integer('used_count').notNull().default(0),
  expiresAt: bigint('expires_at', { mode: 'number' }),
  createdBy: text('created_by').$type<AccountId>().notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  revokedAt: bigint('revoked_at', { mode: 'number' }),
  usedAt: bigint('used_at', { mode: 'number' }),
  usedBy: text('used_by').$type<AccountId>(),
}, (table) => [
  check('invitation_codes_code_format', sql`${table.code} ~ '^[A-HJ-NP-Z2-9]{10}$'`),
  check('invitation_codes_kind_valid', sql`${table.kind} in ('usage', 'time', 'permanent')`),
  check(
    'invitation_codes_limits',
    // CHECK 在结果为 NULL 时视为通过，所以各分支必须显式排除 NULL limit。
    sql`(${table.kind} = 'usage' and ${table.maxUses} is not null and ${table.maxUses} between 1 and 10000 and (${table.expiresAt} is null or ${table.expiresAt} between ${table.createdAt} + 1 and 9007199254740991)) or (${table.kind} = 'time' and ${table.maxUses} is null and ${table.expiresAt} is not null and ${table.expiresAt} between 0 and 9007199254740991) or (${table.kind} = 'permanent' and ${table.maxUses} is null and ${table.expiresAt} is null)`,
  ),
  check(
    'invitation_codes_used_count_valid',
    sql`${table.usedCount} >= 0 and (${table.maxUses} is null or ${table.usedCount} <= ${table.maxUses})`,
  ),
  check('invitation_codes_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check(
    'invitation_codes_revoked_at_safe',
    sql`${table.revokedAt} is null or ${table.revokedAt} between 0 and 9007199254740991`,
  ),
  check('invitation_codes_usage_audit', sql`(${table.usedAt} is null and ${table.usedBy} is null) or (${table.usedAt} is not null and ${table.usedBy} is not null and length(${table.usedBy}) > 0 and ${table.usedCount} > 0 and ${table.usedAt} between ${table.createdAt} and 9007199254740991 and (${table.expiresAt} is null or ${table.usedAt} < ${table.expiresAt}))`),
]);
