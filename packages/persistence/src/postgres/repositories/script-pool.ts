import {
  checkAction, checkPublish, collectCopy, type PoolEntry, type ScriptPoolRepository,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { and, count, desc, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

const { scriptPublications: pubs, scriptPoolActivity: activity, customScriptRefs: refs, customScripts: scripts } = schema;

export function createPostgresScriptPool<T extends PgQueryResultHKT>(
  database: PgDatabase<T, typeof schema>, accountLock: (id: AccountId) => SQL,
): ScriptPoolRepository {
  return {
    async list(viewer, query) {
      const conditions = [eq(pubs.status, 'published')];
      if (query.scope === 'mine') conditions.push(viewer ? eq(pubs.publisherId, viewer.id) : sql`false`);
      if (query.scope === 'reported') conditions.push(viewer?.admin
        ? sql`exists (select 1 from ${activity} where ${activity.publicationId} = ${pubs.id} and ${activity.report} is not null)`
        : sql`false`);
      if (query.q) {
        const term = query.q.toLowerCase();
        conditions.push(sql`(strpos(lower(${pubs.snapshot}->>'name'), ${term}) > 0
          or strpos(lower(${pubs.snapshot}->>'publisher'), ${term}) > 0
          or strpos(lower(${pubs.snapshot}->>'author'), ${term}) > 0)`);
      }
      if (query.players) conditions.push(sql`${pubs.snapshot}->'playable' @> ${JSON.stringify([query.players])}::jsonb`);
      if (query.role) conditions.push(sql`${pubs.snapshot}->'roles' @> ${JSON.stringify([query.role])}::jsonb`);

      const collections = sql<number>`(select count(*)::int from ${activity}
        where ${activity.publicationId} = ${pubs.id} and ${activity.collected})`;
      const rows = await database.select({
        id: pubs.id, publisherId: pubs.publisherId, snapshot: pubs.snapshot, description: pubs.description,
        revision: pubs.revision, publishedAt: pubs.publishedAt, collections, report: activity.report,
      }).from(pubs).leftJoin(activity, and(eq(activity.publicationId, pubs.id), viewer ? eq(activity.accountId, viewer.id) : sql`false`))
        .where(and(...conditions))
        .orderBy(...(query.sort === 'popular' ? [desc(collections)] : []), desc(pubs.publishedAt), desc(pubs.id))
        .offset(query.offset).limit(query.limit + 1);
      const more = rows.length > query.limit;
      if (more) rows.pop();
      const held = viewer && rows.length ? await database.select({ origin: scripts.origin }).from(refs)
        .innerJoin(scripts, eq(scripts.id, refs.scriptId)).where(eq(refs.accountId, viewer.id)) : [];
      const reports = viewer?.admin && rows.length ? await database.select({
        id: activity.publicationId, reason: activity.report, total: count(),
      }).from(activity).where(and(inArray(activity.publicationId, rows.map(r => r.id)), isNotNull(activity.report)))
        .groupBy(activity.publicationId, activity.report) : [];
      const items: PoolEntry[] = rows.map(({ publisherId, report, ...item }) => ({
        ...item, mine: viewer?.id === publisherId, reported: !!report,
        collected: held.some(({ origin }) => origin?.publicationId === item.id && origin.revision === item.revision),
        ...(viewer?.admin && { reports: Object.fromEntries(reports.filter(r => r.id === item.id).map(r => [r.reason, r.total])) }),
      }));
      return { items, more };
    },
    async publish(input) {
      const { publisherId, sourceId } = input.entry;
      return database.transaction(async tx => {
        await tx.execute(accountLock(publisherId));
        const [source] = await tx.select({ script: scripts }).from(scripts)
          .innerJoin(refs, eq(refs.scriptId, scripts.id))
          .where(and(eq(scripts.id, sourceId), eq(refs.accountId, publisherId))).for('update');
        const [existing] = await tx.select().from(pubs)
          .where(and(eq(pubs.publisherId, publisherId), eq(pubs.sourceId, sourceId))).for('update');
        const [total] = await tx.select({ value: count() }).from(pubs)
          .where(and(eq(pubs.publisherId, publisherId), eq(pubs.status, 'published')));
        const result = checkPublish(input, source?.script, existing, total!.value);
        if (result !== 'ok') return result;
        if (existing) {
          await tx.update(pubs).set({ ...input.entry, id: existing.id }).where(eq(pubs.id, existing.id));
        } else await tx.insert(pubs).values(input.entry);
        return 'ok';
      });
    },
    async act(viewer, action) {
      return database.transaction(async tx => {
        // 与个人库创建、移除、写时复制共用账号锁。锁定发布行后才检查版本并写入副本。
        await tx.execute(accountLock(viewer.id));
        const [entry] = await tx.select().from(pubs).where(eq(pubs.id, action.id)).for('update');
        if (!entry) return 'missing';
        const result = checkAction(viewer, action, entry);
        if (result !== 'ok') return result;
        if (action.action === 'withdraw' || action.action === 'takedown') {
          await tx.update(pubs).set({ status: action.action === 'withdraw' ? 'withdrawn' : 'removed' })
            .where(eq(pubs.id, entry.id));
        } else if (action.action === 'dismiss') {
          await tx.update(activity).set({ report: null }).where(eq(activity.publicationId, entry.id));
        } else {
          if (action.action === 'collect') {
            const held = await tx.select({ origin: scripts.origin }).from(refs)
              .innerJoin(scripts, eq(scripts.id, refs.scriptId)).where(eq(refs.accountId, viewer.id));
            if (held.some(({ origin }) => origin?.publicationId === entry.id && origin.revision === entry.revision)) return 'ok';
            if (held.length >= action.limit) return 'library-full';
            const { creatorId, roles, ...copy } = collectCopy(entry, viewer.id, action.copyId, action.now);
            await tx.insert(scripts).values({ ...copy, creatorAccountId: creatorId, roles: [...roles] });
            await tx.insert(refs).values({ scriptId: copy.id, accountId: viewer.id, createdAt: action.now });
          }
          const change = action.action === 'report' ? { report: action.reason } : { collected: true };
          await tx.insert(activity).values({ publicationId: entry.id, accountId: viewer.id, ...change })
            .onConflictDoUpdate({ target: [activity.publicationId, activity.accountId], set: change });
        }
        return 'ok';
      });
    },
  };
}
