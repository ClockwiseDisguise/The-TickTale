import type { AccountRepository } from '@ticktale/accounts';
import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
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
    async list({ query, status, offset, limit }) {
      const conditions: SQL[] = [];
      if (status) conditions.push(eq(table.status, status));
      const needle = query?.trim();
      if (needle) {
        const escaped = needle.replace(/[\\%_]/g, '\\$&');
        conditions.push(or(
          ilike(table.username, `${escaped}%`),
          ilike(table.email, `${escaped}%`),
          ilike(table.displayName, `%${escaped}%`),
        )!);
      }
      const where = conditions.length === 0 ? undefined
        : conditions.length === 1 ? conditions[0] : and(...conditions);
      const [rows, counted] = await Promise.all([
        database.select().from(table).where(where)
          .orderBy(desc(table.createdAt), asc(table.id)).limit(limit).offset(offset),
        database.select({ value: sql<number>`count(*)::int` }).from(table).where(where),
      ]);
      return { accounts: rows, total: counted[0]?.value ?? 0 };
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
    async updateAvatar(id, avatar, avatarVersion) {
      const rows = await database.update(table).set({ avatar, avatarVersion })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
    async updateAvatarFrame(id, avatarFrameId) {
      try {
        const rows = await database.update(table).set({ avatarFrameId })
          .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
        return rows[0];
      } catch (error) {
        // 素材在用例层裁定后、写入前被并发删除：外键冲突等同该素材已不存在。
        if (isForeignKeyViolation(error)) return undefined;
        throw error;
      }
    },
    async clearAvatarFrameReferences(avatarFrameId) {
      // 显式清理保证存储行为一致；外键 ON DELETE SET NULL 只作兜底。
      await database.update(table).set({ avatarFrameId: null })
        .where(eq(table.avatarFrameId, avatarFrameId));
    },
    async updateBubbleTheme(id, bubbleThemeId) {
      try {
        const rows = await database.update(table).set({ bubbleThemeId })
          .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
        return rows[0];
      } catch (error) {
        // 素材在用例层裁定后、写入前被并发删除：外键冲突等同该素材已不存在。
        if (isForeignKeyViolation(error)) return undefined;
        throw error;
      }
    },
    async clearBubbleThemeReferences(bubbleThemeId) {
      await database.update(table).set({ bubbleThemeId: null })
        .where(eq(table.bubbleThemeId, bubbleThemeId));
    },
    async updateCardBack(id, cardBackId) {
      try {
        const rows = await database.update(table).set({ cardBackId })
          .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
        return rows[0];
      } catch (error) {
        // 素材在用例层裁定后、写入前被并发删除：外键冲突等同该素材已不存在。
        if (isForeignKeyViolation(error)) return undefined;
        throw error;
      }
    },
    async clearCardBackReferences(cardBackId) {
      await database.update(table).set({ cardBackId: null })
        .where(eq(table.cardBackId, cardBackId));
    },
    async updateRecordsVisibility(id, recordsVisibility) {
      const rows = await database.update(table).set({ recordsVisibility })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
    async updateTutorialSeen(id, tutorialSeen) {
      const rows = await database.update(table).set({ tutorialSeen })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    },
    async updateEmail(id, email) {
      try {
        const rows = await database.update(table).set({ email }).where(eq(table.id, id)).returning();
        return rows[0] ? { status: 'updated', account: rows[0] } : { status: 'not-found' };
      } catch (error) {
        // 唯一约束是并发下唯一可靠的判重；drizzle 会把驱动错误包进 cause。
        if (isUniqueViolation(error)) return { status: 'email-taken' };
        throw error;
      }
    },
    async updatePasswordHash(id, passwordHash) {
      const rows = await database.update(table).set({ passwordHash })
        .where(eq(table.id, id)).returning();
      return rows[0];
    },
    async disable(id) {
      const rows = await database.update(table).set({ status: 'disabled' })
        .where(eq(table.id, id)).returning();
      return rows[0];
    },
    async enable(id) {
      const rows = await database.update(table).set({ status: 'active' })
        .where(eq(table.id, id)).returning();
      return rows[0];
    },
    async setRole(id, role) {
      const rows = await database.update(table).set({ role })
        .where(eq(table.id, id)).returning();
      return rows[0];
    },
    async touchLastActive(id, at) {
      await database.update(table).set({ lastActiveAt: at }).where(eq(table.id, id));
    },
    async findLastActive(ids) {
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      const rows = await database.select({ id: table.id, lastActiveAt: table.lastActiveAt })
        .from(table).where(inArray(table.id, unique));
      return new Map(rows.flatMap((row) => row.lastActiveAt === null ? [] : [[row.id, row.lastActiveAt] as const]));
    },
  };
}

/** PostgreSQL 唯一约束冲突；本仓库只会在 email 上触发。 */
function isUniqueViolation(error: unknown): boolean {
  return sqlState(error) === '23505';
}

/** 外键冲突：引用的头像框素材刚被并发删除。 */
function isForeignKeyViolation(error: unknown): boolean {
  return sqlState(error) === '23503';
}

function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 4; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
