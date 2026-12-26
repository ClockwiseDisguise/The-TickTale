import { and, count, countDistinct, desc, eq, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { MAX_UNFINISHED_STORY_SAVES, type StorySaveRepository } from '../../story-save.js';
import * as schema from '../schema/index.js';

const { storySaves: saves, accounts } = schema;
const byId = (ownerId: string, id: string) => and(eq(saves.ownerId, ownerId), eq(saves.id, id));

export function createPostgresStorySaveRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): StorySaveRepository {
  return {
    async claimDemoHint(ownerId) {
      const rows = await database.insert(schema.storyDemoHints).values({ ownerId })
        .onConflictDoNothing().returning({ ownerId: schema.storyDemoHints.ownerId });
      return rows.length === 1;
    },
    async list(ownerId, limit) {
      const query = database.select().from(saves).where(eq(saves.ownerId, ownerId))
        .orderBy(desc(saves.updatedAt), desc(saves.id));
      const rows = await (limit === undefined ? query : query.limit(limit));
      return rows.map(({ ownerId: _, ...save }) => save);
    },
    async listForAdmin({ query, status, limit, offset }) {
      const scriptName = sql<string | null>`${saves.data}->>'scriptName'`;
      const phase = sql<string>`${saves.data}->>'phase'`;
      const owner = eq(saves.ownerId, accounts.id);
      const match = query?.startsWith('@') ? eq(accounts.username, query.slice(1).toLowerCase())
        : query ? or(...[accounts.username, accounts.displayName, saves.ownerId, saves.name, scriptName]
          .map(field => sql`strpos(lower(${field}), lower(${query})) > 0`)) : undefined;
      const filters = and(status ? eq(saves.finished, status === 'finished') : undefined, match);
      const [counts] = await database.select({ total: count(), owners: countDistinct(saves.ownerId) })
        .from(saves).innerJoin(accounts, owner).where(filters);
      const items = await database.select({
        ownerId: saves.ownerId, username: accounts.username, displayName: accounts.displayName,
        id: saves.id, name: saves.name, createdAt: saves.createdAt, updatedAt: saves.updatedAt, finished: saves.finished,
        phase, scriptName, seatCount: sql<number>`(${saves.data}->>'seatCount')::int`,
        gameId: sql<string | null>`case when ${phase} <> '准备中' then ${saves.data}->>'gameId' end`,
      }).from(saves).innerJoin(accounts, owner).where(filters)
        .orderBy(desc(saves.updatedAt), desc(saves.id), desc(saves.ownerId)).limit(limit).offset(offset);
      return { ...counts!, items };
    },
    async put(ownerId, save, expectedVersion) {
      if (save.version !== expectedVersion + 1) return 'conflict';
      return database.transaction(async tx => {
        // 按账号串行分配名额，行锁防止校验版本后存档又被另一台设备删除。
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('story_saves'), hashtext(${ownerId}))`);
        const key = byId(ownerId, save.id);
        const [current] = await tx.select({ version: saves.version, finished: saves.finished })
          .from(saves).where(key).for('update');
        if ((current?.version ?? 0) !== expectedVersion) return 'conflict';
        if (!save.finished && (!current || current.finished)) {
          const [unfinished] = await tx.select({ total: count() }).from(saves)
            .where(and(eq(saves.ownerId, ownerId), eq(saves.finished, false)));
          if (unfinished && unfinished.total >= MAX_UNFINISHED_STORY_SAVES) return 'limit';
        }
        if (current) await tx.update(saves).set({ ...save, ownerId }).where(key);
        else await tx.insert(saves).values({ ...save, ownerId });
        return 'saved';
      });
    },
    async remove(ownerId, id, expectedVersion) {
      const removed = await database.delete(saves)
        .where(and(byId(ownerId, id), eq(saves.version, expectedVersion))).returning({ id: saves.id });
      return removed.length > 0;
    },
  };
}
