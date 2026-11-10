import type { RegistrationInvitationRepository } from '@ticktale/accounts';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';
import { createPostgresAccountRepository } from './account-repository.js';

/** 邀请行锁把撤销与兑换串行化；账号 insert 和使用标记在同一事务中提交或回滚。 */
export function createPostgresRegistrationInvitationRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): RegistrationInvitationRepository {
  const table = schema.registrationInvitations;
  return {
    async insert(invitation) {
      await database.insert(table).values(invitation);
    },
    async findByTokenHash(tokenHash) {
      const rows = await database.select().from(table).where(eq(table.tokenHash, tokenHash)).limit(1);
      return rows[0];
    },
    async list({ offset, limit }) {
      const [invitations, counted] = await Promise.all([
        database.select().from(table).orderBy(desc(table.createdAt), asc(table.id)).offset(offset).limit(limit),
        database.select({ value: sql<number>`count(*)::int` }).from(table),
      ]);
      return { invitations, total: counted[0]?.value ?? 0 };
    },
    async revoke(id, now) {
      const updated = await database.update(table).set({ revokedAt: now }).where(and(
        eq(table.id, id), isNull(table.usedAt), isNull(table.revokedAt), gt(table.expiresAt, now),
      )).returning();
      if (updated[0]) return updated[0];
      const rows = await database.select().from(table).where(eq(table.id, id)).limit(1);
      return rows[0];
    },
    async redeem(tokenHash, account, now) {
      return database.transaction(async (tx) => {
        const rows = await tx.select().from(table).where(eq(table.tokenHash, tokenHash)).limit(1).for('update');
        const invitation = rows[0];
        if (!invitation || invitation.usedAt !== null || invitation.revokedAt !== null || invitation.expiresAt <= now) {
          return 'invitation-invalid';
        }
        const result = await createPostgresAccountRepository(tx).insert(account);
        if (result !== 'inserted') return result;
        await tx.update(table).set({ usedAt: now, usedBy: account.id }).where(eq(table.id, invitation.id));
        return 'inserted';
      });
    },
  };
}
