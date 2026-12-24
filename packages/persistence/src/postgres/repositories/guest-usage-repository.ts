import { and, between, count, countDistinct, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { addGameCounts, dayTotals, guestTotals, type GuestUsageRepository } from '../../guest-usage.js';
import * as schema from '../schema/index.js';

const { guestVisits: visits, guestEntries: entries, guestGames: games, adminActivity: activity } = schema;
const joined = eq(entries.code, visits.code);
const requests = sql<number>`sum(${entries.requests})`.mapWith(Number);
const hasCode = (codes: typeof games.codes | typeof activity.codes, code?: string) =>
  code === undefined ? undefined : sql`lower_guest_codes(${codes}) @> ARRAY[lower(${code})]`;

export function createPostgresGuestUsage<TResult extends PgQueryResultHKT>(
  db: PgDatabase<TResult, typeof schema>,
): GuestUsageRepository {
  return {
    async saveVisit(visit, day, activeDay) {
      const save = (client: typeof db) => client.insert(visits).values(visit)
        .onConflictDoUpdate({ target: visits.code, set: visit });
      if (!day && !activeDay) { await save(db); return; }
      await db.transaction(async tx => {
        await save(tx);
        if (day) await tx.insert(entries).values({ day, code: visit.code, requests: 1 }).onConflictDoUpdate({
          target: [entries.day, entries.code], set: { requests: sql`${entries.requests} + 1` },
        });
        if (activeDay && activeDay !== day) {
          await tx.insert(entries).values({ day: activeDay, code: visit.code, requests: 0 }).onConflictDoNothing();
        }
      });
    },
    async visits({ first, last, mode, query, limit, offset }) {
      const where = and(between(entries.day, first, last), eq(visits.mode, mode),
        query ? or(...[visits.code, visits.roomId, visits.scriptName].map(field =>
          sql`strpos(lower(${field}), lower(${query})) > 0`)) : undefined);
      const [items, [total]] = await Promise.all([
        db.select({ visit: visits, requests, status: games.status }).from(entries).innerJoin(visits, joined)
          .leftJoin(games, eq(games.gameId, visits.gameId)).where(where).groupBy(visits.code, games.status)
          .orderBy(desc(visits.lastSeen), desc(visits.code)).limit(limit).offset(offset),
        db.select({ n: countDistinct(entries.code) }).from(entries).innerJoin(visits, joined).where(where),
      ]);
      return { items: items.map(row => ({ ...row.visit, requests: row.requests, status: row.status })), total: total?.n ?? 0 };
    },
    async report({ first, last }, activeSince) {
      const range = between(entries.day, first, last);
      const [byDay, unique, outcomes, active] = await Promise.all([
        db.select({ mode: visits.mode, day: entries.day, sessions: count(), requests })
          .from(entries).innerJoin(visits, joined).where(range).groupBy(visits.mode, entries.day),
        db.select({ mode: visits.mode, sessions: countDistinct(entries.code) })
          .from(entries).innerJoin(visits, joined).where(range).groupBy(visits.mode),
        db.select({ day: games.day, mode: games.source, status: games.status, n: count() })
          .from(games).where(between(games.day, first, last)).groupBy(games.day, games.source, games.status),
        db.select({ mode: visits.mode, n: count() }).from(visits)
          .where(and(isNull(visits.closed), gte(visits.lastActionAt, activeSince))).groupBy(visits.mode),
      ]);
      const result = guestTotals();
      for (const row of byDay) {
        const daily = (result.days[row.day] ??= dayTotals())[row.mode];
        daily.requests = row.requests;
        daily.sessions = row.sessions;
        result[row.mode].requests += row.requests;
      }
      for (const row of unique) result[row.mode].sessions = row.sessions;
      for (const row of active) result[row.mode].active = row.n;
      for (const { day, mode, status, n } of outcomes) addGameCounts(result, day, mode, status, n);
      return result;
    },
    async startGame(game) { await db.insert(games).values(game).onConflictDoNothing(); },
    async endGame(id, endedAt, winner) {
      await db.update(games).set({ endedAt, status: winner ? 'finished' : 'interrupted', winner: winner ?? null })
        .where(and(eq(games.gameId, id), eq(games.status, 'running')));
    },
    async game(id) { return (await db.select().from(games).where(eq(games.gameId, id)))[0]; },
    async games(q) {
      const needle = q.query;
      const match = needle ? or(...[games.title, games.roomId, games.gameId, games.scriptName, games.starterDisplayName,
        sql`array_to_string(${games.codes}, ' ')`].map(field => sql`strpos(lower(${field}), lower(${needle})) > 0`)) : undefined;
      if (q.source === 'simulation' || q.source === 'legacy' || q.storytellerType === 'unknown') return [];
      return db.select().from(games).where(and(match,
        q.first !== undefined ? gte(games.day, q.first) : undefined,
        q.last !== undefined ? lte(games.day, q.last) : undefined,
        q.roomId !== undefined ? eq(games.roomId, q.roomId) : undefined, hasCode(games.codes, q.code),
        q.source && eq(games.source, q.source), q.identity && eq(games.identity, q.identity),
        q.roster && eq(games.roster, q.roster), q.storytellerType && eq(games.storytellerType, q.storytellerType),
        q.status && eq(games.status, q.status),
        q.after && sql`(${games.startedAt}, ${games.gameId}) < (${q.after.at}, ${q.after.gameId})`,
      )).orderBy(desc(games.startedAt), desc(games.gameId)).limit(q.limit).offset(q.offset ?? 0);
    },
    async appendActivity(row) {
      await db.insert(activity).values(row);
    },
    async history(q) {
      const where = and(
        q.from !== undefined ? gte(activity.at, q.from) : undefined,
        q.until !== undefined ? lt(activity.at, q.until) : undefined,
        q.mode && eq(activity.mode, q.mode),
        q.spaceId !== undefined ? eq(activity.spaceId, q.spaceId) : undefined,
        q.roomId !== undefined ? eq(activity.roomId, q.roomId) : undefined,
        q.gameId !== undefined ? eq(activity.gameId, q.gameId) : undefined,
        q.guestsOnly ? sql`cardinality(${activity.codes}) > 0` : undefined,
        hasCode(activity.codes, q.code),
      );
      const order = [desc(activity.at), desc(activity.id)];
      let page;
      if (q.spaces) {
        // 仅用索引列选出每个实例最新的匹配记录，分页后再读取详情。
        const latest = db.selectDistinctOn([activity.spaceId], { id: activity.id, at: activity.at })
          .from(activity).where(where).orderBy(activity.spaceId, ...order).as('latest');
        const ids = db.select({ id: latest.id }).from(latest)
          .orderBy(desc(latest.at), desc(latest.id)).limit(q.limit).offset(q.offset);
        page = db.select().from(activity).where(inArray(activity.id, ids)).orderBy(...order);
      } else {
        page = db.select().from(activity).where(where).orderBy(...order).limit(q.limit).offset(q.offset);
      }
      const [items, [total]] = await Promise.all([
        page, db.select({ n: q.spaces ? countDistinct(activity.spaceId) : count() }).from(activity).where(where),
      ]);
      return { items, total: total?.n ?? 0 };
    },
    async recover(now) {
      await db.update(visits).set({ closed: 'restart' }).where(isNull(visits.closed));
      await db.update(games).set({ status: 'interrupted', endedAt: now }).where(eq(games.status, 'running'));
    },
    async prune(before) {
      await db.delete(visits).where(and(isNotNull(visits.closed), lt(visits.lastSeen, before)));
      await db.delete(games).where(lt(games.endedAt, before));
      await db.delete(activity).where(lt(activity.at, before));
    },
  };
}
