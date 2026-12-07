import type {
  CreateCustomScriptResult, CustomScriptRecord, CustomScriptRepository,
  ImportCustomScriptResult, RemoveCustomScriptRefResult, UpdateCustomScriptInput, UpdateCustomScriptResult,
} from '@ticktale/accounts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

const { customScriptRefs: refs, customScripts: scripts } = schema;
type ScriptRow = typeof scripts.$inferSelect;

const toRecord = (row: ScriptRow): CustomScriptRecord => ({
  id: row.id,
  creatorId: row.creatorAccountId,
  name: row.name,
  roles: [...row.roles],
  minPlayers: row.minPlayers,
  maxPlayers: row.maxPlayers,
  derivedFromId: row.derivedFromId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/**
 * 自定义剧本的 PostgreSQL / PGlite 共用实现。创建与导入按账号取事务级
 * advisory lock 串行计数；编辑与删除对剧本行加锁，归零删除与写时复制
 * 都在同一事务内完成。
 */
export function createPostgresCustomScriptRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): CustomScriptRepository {
  /** 引用总量直接从引用行聚合，避免计数器与引用行漂移。 */
  const countRefs = async (scriptIds: readonly string[]): Promise<Map<string, number>> => {
    if (scriptIds.length === 0) return new Map();
    const rows = await database.select({ scriptId: refs.scriptId, value: sql<number>`count(*)::int` })
      .from(refs)
      .where(inArray(refs.scriptId, [...scriptIds]))
      .groupBy(refs.scriptId);
    return new Map(rows.map((row) => [row.scriptId, row.value]));
  };

  return {
    async listMine(accountId, options) {
      const rows = await database
        .select({ script: scripts })
        .from(scripts)
        .innerJoin(refs, and(eq(refs.scriptId, scripts.id), eq(refs.accountId, accountId)))
        .orderBy(desc(scripts.updatedAt), desc(scripts.id))
        .offset(options.offset)
        .limit(options.limit);
      const counts = await countRefs(rows.map((row) => row.script.id));
      return rows.map((row) => ({ script: toRecord(row.script), refCount: counts.get(row.script.id) ?? 0 }));
    },
    async find(scriptId) {
      const [row] = await database
        .select({
          script: scripts,
          refCount: sql<number>`(select count(*)::int from ${refs} where ${refs.scriptId} = ${scripts.id})`,
        })
        .from(scripts)
        .where(eq(scripts.id, scriptId))
        .limit(1);
      if (!row) return undefined;
      return { script: toRecord(row.script), refCount: row.refCount };
    },
    async create(script, limit): Promise<CreateCustomScriptResult> {
      return database.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${script.creatorId}))`);
        const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(refs)
          .where(eq(refs.accountId, script.creatorId));
        if ((count?.value ?? 0) >= limit) return 'limit-reached';
        await tx.insert(scripts).values({
          id: script.id,
          creatorAccountId: script.creatorId,
          name: script.name,
          roles: [...script.roles],
          minPlayers: script.minPlayers,
          maxPlayers: script.maxPlayers,
          derivedFromId: script.derivedFromId,
          createdAt: script.createdAt,
          updatedAt: script.updatedAt,
        });
        await tx.insert(refs).values({ scriptId: script.id, accountId: script.creatorId, createdAt: script.createdAt });
        return 'created';
      });
    },
    async importRef(scriptId, accountId, createdAt, limit): Promise<ImportCustomScriptResult> {
      return database.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${accountId}))`);
        const [script] = await tx.select({ id: scripts.id }).from(scripts)
          .where(eq(scripts.id, scriptId)).for('update');
        if (!script) return 'not-found';
        const [existing] = await tx.select({ scriptId: refs.scriptId }).from(refs)
          .where(and(eq(refs.scriptId, scriptId), eq(refs.accountId, accountId))).limit(1);
        if (existing) return 'already-held';
        const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(refs)
          .where(eq(refs.accountId, accountId));
        if ((count?.value ?? 0) >= limit) return 'limit-reached';
        await tx.insert(refs).values({ scriptId, accountId, createdAt });
        return 'imported';
      });
    },
    async removeRef(scriptId, accountId): Promise<RemoveCustomScriptRefResult> {
      return database.transaction(async (tx) => {
        const [script] = await tx.select({ id: scripts.id }).from(scripts)
          .where(eq(scripts.id, scriptId)).for('update');
        if (!script) return 'not-found';
        const removed = await tx.delete(refs)
          .where(and(eq(refs.scriptId, scriptId), eq(refs.accountId, accountId)))
          .returning({ scriptId: refs.scriptId });
        if (removed.length === 0) return 'absent';
        const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(refs)
          .where(eq(refs.scriptId, scriptId));
        if ((count?.value ?? 0) === 0) await tx.delete(scripts).where(eq(scripts.id, scriptId));
        return 'removed';
      });
    },
    async update(input: UpdateCustomScriptInput): Promise<UpdateCustomScriptResult> {
      return database.transaction(async (tx) => {
        const [script] = await tx.select().from(scripts)
          .where(eq(scripts.id, input.scriptId)).for('update');
        if (!script) return { status: 'not-found' };
        const [held] = await tx.select({ scriptId: refs.scriptId }).from(refs)
          .where(and(eq(refs.scriptId, input.scriptId), eq(refs.accountId, input.accountId))).limit(1);
        if (!held) return { status: 'forbidden' };

        const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(refs)
          .where(eq(refs.scriptId, input.scriptId));
        if ((count?.value ?? 0) === 1) {
          const [updated] = await tx.update(scripts).set({
            name: input.name,
            roles: [...input.roles],
            minPlayers: input.minPlayers,
            maxPlayers: input.maxPlayers,
            updatedAt: input.updatedAt,
          }).where(eq(scripts.id, input.scriptId)).returning();
          return { status: 'updated', script: toRecord(updated!), refCount: 1 };
        }

        const [copy] = await tx.insert(scripts).values({
          id: input.copyId,
          creatorAccountId: input.accountId,
          name: input.name,
          roles: [...input.roles],
          minPlayers: input.minPlayers,
          maxPlayers: input.maxPlayers,
          derivedFromId: input.scriptId,
          createdAt: input.updatedAt,
          updatedAt: input.updatedAt,
        }).returning();
        await tx.insert(refs).values({ scriptId: input.copyId, accountId: input.accountId, createdAt: input.updatedAt });
        await tx.delete(refs).where(and(eq(refs.scriptId, input.scriptId), eq(refs.accountId, input.accountId)));
        return { status: 'copied', script: toRecord(copy!), refCount: 1 };
      });
    },
    async hasRef(scriptId, accountId) {
      const [row] = await database.select({ scriptId: refs.scriptId }).from(refs)
        .where(and(eq(refs.scriptId, scriptId), eq(refs.accountId, accountId))).limit(1);
      return row !== undefined;
    },
  };
}
