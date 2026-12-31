import { AccountError } from '@ticktale/accounts';
import type { AccountRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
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

  type AssetReferenceField = 'avatarFrameId' | 'bubbleThemeId' | 'cardBackId';

  async function updateAssetReference(field: AssetReferenceField, id: AccountId, value: string | null) {
    try {
      const rows = await database.update(table)
        .set({ [field]: value } as Partial<typeof table.$inferInsert>)
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
    } catch (error) {
      // 素材在用例层裁定后、写入前被并发删除：外键冲突等同该素材已不存在。
      if (isForeignKeyViolation(error)) return undefined;
      throw error;
    }
  }

  async function clearAssetReferences(field: AssetReferenceField, assetId: string) {
    // 显式清理保证存储行为一致；外键 ON DELETE SET NULL 只作兜底。
    await database.update(table)
      .set({ [field]: null } as Partial<typeof table.$inferInsert>)
      .where(eq(table[field], assetId));
  }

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
    async insertBound(account, subjectId, now) {
      return database.transaction(async tx => {
        const subjects = schema.registrationSubjects;
        const owned = and(eq(subjects.id, subjectId), eq(subjects.accountId, account.id), eq(subjects.state, 'bound'));
        const [bound] = await tx.select().from(subjects).where(owned).for('update');
        const at = now();
        if (!bound || bound.expiresAt === null || !Number.isSafeInteger(at) || at < 0 || bound.expiresAt <= at) {
          throw new AccountError('admission-already-used', 'registration subject is unavailable');
        }
        const result = await createPostgresAccountRepository(tx).insert(account);
        if (result !== 'inserted') return result;
        const confirmed = await tx.update(subjects).set({ expiresAt: null })
          .where(and(owned, eq(subjects.expiresAt, bound.expiresAt))).returning({ id: subjects.id });
        if (confirmed.length !== 1) throw new Error('registration subject commit failed');
        return result;
      });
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
      return updateAssetReference('avatarFrameId', id, avatarFrameId);
    },
    async clearAvatarFrameReferences(avatarFrameId) {
      await clearAssetReferences('avatarFrameId', avatarFrameId);
    },
    async updateBubbleTheme(id, bubbleThemeId) {
      return updateAssetReference('bubbleThemeId', id, bubbleThemeId);
    },
    async clearBubbleThemeReferences(bubbleThemeId) {
      await clearAssetReferences('bubbleThemeId', bubbleThemeId);
    },
    async updateCardBack(id, cardBackId) {
      return updateAssetReference('cardBackId', id, cardBackId);
    },
    async clearCardBackReferences(cardBackId) {
      await clearAssetReferences('cardBackId', cardBackId);
    },
    async updateLoadingAnimation(id, loadingAnimation) {
      const rows = await database.update(table).set({ loadingAnimation })
        .where(and(eq(table.id, id), eq(table.status, 'active'))).returning();
      return rows[0];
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
    async commitSession(input) {
      const valid = and(eq(table.id, input.accountId), eq(table.status, 'active'),
        eq(table.passwordHash, input.expectedPasswordHash), eq(table.sessionEpoch, input.sessionEpoch));
      const { browserId, browserEpoch, observedBrowserEpoch } = input;
      if (browserId === null) {
        if (browserEpoch !== null) return undefined;
        return (await database.select().from(table).where(valid).limit(1))[0];
      }
      if (browserEpoch === null || !Number.isSafeInteger(browserEpoch)) return undefined;
      // 同浏览器并发登录可共享刚提交的代次，其他浏览器只能从观察到的代次前进一步。
      const matches = and(eq(table.browserId, browserId), eq(table.browserEpoch, browserEpoch));
      const switching = browserEpoch === observedBrowserEpoch + 1;
      if (!switching && browserEpoch !== observedBrowserEpoch) return undefined;
      const [row] = await database.update(table).set({ browserId, browserEpoch })
        .where(and(valid, switching ? or(matches, and(eq(table.browserEpoch, observedBrowserEpoch),
          sql`${table.browserId} is distinct from ${browserId}`)) : matches)).returning();
      return row;
    },
    async bumpSessionEpoch(id) {
      const [row] = await database.update(table).set({ sessionEpoch: sql`${table.sessionEpoch} + 1`, browserId: null })
        .where(eq(table.id, id)).returning();
      return row;
    },
    async updatePasswordHash(id, passwordHash) {
      const rows = await database.update(table).set({ passwordHash, sessionEpoch: sql`${table.sessionEpoch} + 1`, browserId: null })
        .where(eq(table.id, id)).returning();
      return rows[0];
    },
    async disable(id) {
      const rows = await database.update(table).set({
        status: 'disabled', browserId: null,
        sessionEpoch: sql`case when ${table.status} = 'active' then ${table.sessionEpoch} + 1 else ${table.sessionEpoch} end`,
      })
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
