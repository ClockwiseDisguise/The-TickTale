import { randomUUID } from 'node:crypto';
import type { RegistrationInvitation, RegistrationInvitationRepository } from '@ticktale/accounts';
import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';
import { createPostgresAccountRepository } from './account-repository.js';

function view(row: typeof schema.invitationCodes.$inferSelect): RegistrationInvitation {
  return { id: row.registrationInvitationId!, tokenHash: row.registrationTokenHash!, createdBy: row.createdBy,
    createdAt: row.createdAt, expiresAt: row.expiresAt!, usedAt: row.usedAt, usedBy: row.usedBy, revokedAt: row.revokedAt };
}
/** 已发出的令牌继续使用，但兑换与管理都操作统一的 invitation_codes 表。 */
export function createPostgresRegistrationInvitationRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): RegistrationInvitationRepository {
  const table = schema.invitationCodes;
  return {
    async insert(invitation) {
      const values = { id: invitation.id, code: null, kind: 'usage' as const, maxUses: 1,
        usedCount: invitation.usedAt === null ? 0 : 1, expiresAt: invitation.expiresAt,
        createdBy: invitation.createdBy, createdAt: invitation.createdAt, revokedAt: invitation.revokedAt,
        usedAt: invitation.usedAt, usedBy: invitation.usedBy, registrationTokenHash: invitation.tokenHash,
        registrationInvitationId: invitation.id };
      const inserted = await database.insert(table).values(values).onConflictDoNothing({ target: table.id }).returning({ id: table.id });
      if (!inserted.length) await database.insert(table).values({ ...values, id: `registration:${invitation.id}:${randomUUID()}` });
    },
    async findByTokenHash(tokenHash) {
      const rows = await database.select().from(table).where(eq(table.registrationTokenHash, tokenHash)).limit(1);
      return rows[0] && view(rows[0]);
    },
    async list({ offset, limit }) {
      const predicate = isNotNull(table.registrationInvitationId);
      const [rows, counted] = await Promise.all([
        database.select().from(table).where(predicate).orderBy(desc(table.createdAt), asc(table.id)).offset(offset).limit(limit),
        database.select({ value: sql<number>`count(*)::int` }).from(table).where(predicate),
      ]);
      return { invitations: rows.map(view), total: counted[0]?.value ?? 0 };
    },
    async revoke(id, now) {
      const updated = await database.update(table).set({ revokedAt: now }).where(and(
        eq(table.registrationInvitationId, id), isNull(table.usedAt), isNull(table.revokedAt), gt(table.expiresAt, now),
      )).returning();
      if (updated[0]) return view(updated[0]);
      const rows = await database.select().from(table).where(eq(table.registrationInvitationId, id)).limit(1);
      return rows[0] && view(rows[0]);
    },
    async redeem(tokenHash, account, now) {
      return database.transaction(async tx => {
        const rows = await tx.select().from(table).where(eq(table.registrationTokenHash, tokenHash)).limit(1).for('update');
        const invitation = rows[0];
        if (!invitation || invitation.usedCount >= 1 || invitation.revokedAt !== null || invitation.expiresAt! <= now) return 'invitation-invalid';
        const result = await createPostgresAccountRepository(tx).insert(account);
        if (result !== 'inserted') return result;
        await tx.update(table).set({ usedAt: now, usedBy: account.id, usedCount: 1 }).where(eq(table.id, invitation.id));
        return 'inserted';
      });
    },
  };
}
