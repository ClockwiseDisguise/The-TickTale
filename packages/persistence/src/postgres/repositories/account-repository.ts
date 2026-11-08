import type { AccountRepository } from '@ticktale/accounts';
import { and, asc, eq, ilike, inArray, ne, or } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/**
 * 同一组 PostgreSQL 查询可由 node-postgres 或 PGlite 执行；测试走真实 SQL，
 * 不另写一套“内存里的 SQL 行为”。连接和事务的生命周期归宿主。
 */
export function createPostgresAccountRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AccountRepository {
  const table = schema.accounts;
  return {
    async findById(id) {
      const rows = await database.select().from(table).where(eq(table.id, id)).limit(1);
      return rows[0];
    },
    async findByUsername(username) {
      const rows = await database.select().from(table).where(eq(table.username, username)).limit(1);
      return rows[0];
    },
    async findMany(ids) {
      const unique = [...new Set(ids)];
      if (unique.length === 0) return [];
      return database.select().from(table).where(inArray(table.id, unique));
    },
    async search(query, { excludeId, limit }) {
      // 转义 LIKE 元字符，搜索词只按字面前缀/包含匹配。
      const escaped = query.replace(/[\\%_]/g, '\\$&');
      return database.select().from(table).where(and(
        eq(table.status, 'active'),
        ne(table.id, excludeId),
        or(ilike(table.username, `${escaped}%`), ilike(table.displayName, `%${escaped}%`)),
      )).orderBy(asc(table.username)).limit(limit);
    },
    async insert(account) {
      const rows = await database.insert(table).values(account)
        .onConflictDoNothing().returning({ id: table.id });
      if (rows.length === 1) return 'inserted';
      // 冲突后再核对主键/用户名/邮箱，保留端口“撞 id 是生成器故障”的语义；
      // 不是先查再写。username 与 email 同时冲突时按端口约定优先报用户名。
      const ids = await database.select({ id: table.id }).from(table).where(eq(table.id, account.id)).limit(1);
      if (ids.length) throw new Error('account id collision');
      const usernames = await database.select({ id: table.id }).from(table)
        .where(eq(table.username, account.username)).limit(1);
      if (usernames.length) return 'username-taken';
      const emails = await database.select({ id: table.id }).from(table)
        .where(eq(table.email, account.email)).limit(1);
      if (emails.length) return 'email-taken';
      throw new Error('account insert failed without a conflicting row');
    },
    async updateDisplayName(id, displayName) {
      const rows = await database.update(table).set({ displayName })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
    async updateAvatar(id, avatar) {
      const rows = await database.update(table).set({ avatar })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
    async updateProfileHidden(id, profileHidden) {
      const rows = await database.update(table).set({ profileHidden })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
    async disable(id) {
      const rows = await database.update(table).set({ status: 'disabled' })
        .where(eq(table.id, id)).returning();
      return rows[0];
    },
  };
}
