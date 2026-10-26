import type { AccountRepository } from '@ticktale/accounts';
import { and, eq } from 'drizzle-orm';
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
    async insert(account) {
      const rows = await database.insert(table).values(account)
        .onConflictDoNothing({ target: table.username }).returning({ id: table.id });
      if (rows.length === 1) return true;
      // PostgreSQL 会优先处理指定的 username 冲突，哪怕 id 同时也撞了。
      // 冲突后再核对主键，保留端口“撞 id 是生成器故障”的语义；不是先查再写。
      const ids = await database.select({ id: table.id }).from(table).where(eq(table.id, account.id)).limit(1);
      if (ids.length) throw new Error('account id collision');
      return false;
    },
    async updateDisplayName(id, displayName) {
      const rows = await database.update(table).set({ displayName })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
  };
}
