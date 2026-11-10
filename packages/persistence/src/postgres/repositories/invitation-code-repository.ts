import type { InvitationCodeRepository } from '@ticktale/accounts';
import { and, asc, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

export function createPostgresInvitationCodeRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): InvitationCodeRepository {
  const table = schema.invitationCodes;
  const publicView = (row: typeof table.$inferSelect) => {
    const { registrationTokenHash, registrationInvitationId: _id, usedAt, usedBy, ...invitation } = row;
    return { ...invitation, ...(registrationTokenHash !== null ? { usedAt, usedBy } : {}) };
  };
  return {
    async insert(invitation) {
      const rows = await database.insert(table).values(invitation)
        .onConflictDoNothing().returning({ id: table.id });
      return rows.length === 1;
    },
    async list({ offset, limit }) {
      const [rows, counted] = await Promise.all([
        database.select().from(table)
          .orderBy(desc(table.createdAt), asc(table.id)).limit(limit).offset(offset),
        database.select({ value: sql<number>`count(*)::int` }).from(table),
      ]);
      return { invitations: rows.map(publicView), total: counted[0]?.value ?? 0 };
    },
    async revoke(id, revokedAt) {
      const rows = await database.update(table)
        .set({ revokedAt: sql`coalesce(${table.revokedAt}, ${revokedAt})` })
        .where(and(eq(table.id, id), or(isNull(table.registrationTokenHash), and(isNull(table.usedAt), gt(table.expiresAt, revokedAt))))).returning();
      if (rows[0]) return publicView(rows[0]);
      const existing = await database.select().from(table).where(eq(table.id, id)).limit(1);
      return existing[0] && publicView(existing[0]);
    },
    async consume(code, at) {
      // 有效性判定与自增必须在同一条 UPDATE 中完成，并发注册才不会共享同一次数。
      const rows = await database.update(table)
        .set({ usedCount: sql`${table.usedCount} + 1` })
        .where(and(
          eq(table.code, code),
          isNull(table.revokedAt),
          or(isNull(table.expiresAt), gt(table.expiresAt, at)),
          or(isNull(table.maxUses), sql`${table.usedCount} < ${table.maxUses}`),
        ))
        .returning();
      return rows[0] && publicView(rows[0]);
    },
    async release(code) {
      await database.update(table)
        .set({ usedCount: sql`${table.usedCount} - 1` })
        .where(and(eq(table.code, code), gt(table.usedCount, 0)));
    },
  };
}
