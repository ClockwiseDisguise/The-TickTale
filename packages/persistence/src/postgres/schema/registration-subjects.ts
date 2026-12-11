import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * 「一 subject 一账号」的占用表。唯一键只含 plugin_id + subject_digest：
 * plugin_version 只是审计元数据，让它参与唯一键会在递增版本时静默重置占用。
 * account_id 不设外键：bind 早于账号写入，非延迟外键会直接违例，
 * 一致性由 bind / confirm / release 的顺序与占位窗口过期接管保证。
 */
export const registrationSubjects = pgTable('registration_subjects', {
  /** grant 的归属标识：release / bind 靠它认出自己那一行，接管时必须改写。 */
  id: text('id').primaryKey(),
  /** 绑定早于账号写入，因此此刻账号可能还不存在。 */
  accountId: text('account_id').$type<AccountId>().unique(),
  pluginId: text('plugin_id').notNull(),
  /** 仅审计：身份语义变化应发布新插件 id，而不是靠版本区分。 */
  pluginVersion: text('plugin_version').notNull(),
  /** HMAC 摘要，不落任何明文身份信息。 */
  subjectDigest: text('subject_digest').notNull(),
  state: text('state', { enum: ['pending', 'bound'] }).notNull(),
  /** 非空 = 占位窗口；NULL = 已确认的长期占用，接管条件永远不成立。 */
  expiresAt: bigint('expires_at', { mode: 'number' }),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
}, (table) => [
  uniqueIndex('registration_subjects_subject_idx').on(table.pluginId, table.subjectDigest),
  check('registration_subjects_plugin_id_format', sql`${table.pluginId} ~ '^[a-z0-9][a-z0-9-]{1,63}$'`),
  check('registration_subjects_subject_digest_format', sql`${table.subjectDigest} ~ '^[0-9a-f]{64}$'`),
  check('registration_subjects_state_valid', sql`${table.state} in ('pending', 'bound')`),
  // 显式判空，避免 CHECK 的三值逻辑把 NULL account_id 当作通过。
  // pending 还必须有窗口：expires_at 为 NULL 的 pending 行不会被任何 claim 接管，
  // 也不能 bind / confirm / release，会永久占死该 subject。
  check(
    'registration_subjects_state_account',
    sql`(${table.state} = 'pending' and ${table.accountId} is null and ${table.expiresAt} is not null) or (${table.state} = 'bound' and ${table.accountId} is not null)`,
  ),
  // CHECK 在结果为 NULL 时视为通过，所以可空列必须显式排除 NULL。
  check(
    'registration_subjects_expires_at_safe',
    sql`${table.expiresAt} is null or ${table.expiresAt} between 0 and 9007199254740991`,
  ),
  check('registration_subjects_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
]);
