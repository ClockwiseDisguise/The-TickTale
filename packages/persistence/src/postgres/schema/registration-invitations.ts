import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, varchar } from 'drizzle-orm/pg-core';

export const registrationInvitations = pgTable('registration_invitations', {
  id: text('id').primaryKey(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  createdBy: text('created_by').$type<AccountId>().notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  usedAt: bigint('used_at', { mode: 'number' }),
  usedBy: text('used_by').$type<AccountId>(),
  revokedAt: bigint('revoked_at', { mode: 'number' }),
}, (table) => [
  index('registration_invitations_created_order').on(table.createdAt.desc(), table.id),
  check('registration_invitations_id_nonempty', sql`length(${table.id}) > 0`),
  check('registration_invitations_hash_valid', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('registration_invitations_creator_nonempty', sql`length(${table.createdBy}) > 0`),
  check('registration_invitations_created_at_safe', sql`${table.createdAt} between 0 and 9007199254740991`),
  check('registration_invitations_expiry_safe', sql`${table.expiresAt} > ${table.createdAt} and ${table.expiresAt} <= 9007199254740991`),
  check('registration_invitations_used_valid', sql`(${table.usedAt} is null and ${table.usedBy} is null) or (${table.usedAt} is not null and ${table.usedBy} is not null and length(${table.usedBy}) > 0 and ${table.usedAt} >= ${table.createdAt} and ${table.usedAt} < ${table.expiresAt})`),
  check('registration_invitations_revoked_valid', sql`${table.revokedAt} is null or (${table.revokedAt} >= ${table.createdAt} and ${table.revokedAt} <= 9007199254740991 and ${table.usedAt} is null)`),
]);
