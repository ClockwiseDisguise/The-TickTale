import { and, between, count, countDistinct, desc, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { dayTotals, guestTotals, type GuestUsageRepository } from '../../guest-usage.js';
import * as schema from '../schema/index.js';

const { guestVisits: visits, guestEntries: entries, guestGames: games } = schema;
const joined = eq(entries.code, visits.code);
const requests = sql<number>`sum(${entries.requests})`.mapWith(Number);
export function createPostgresGuestUsage<TResult extends PgQueryResultHKT>(
  db: PgDatabase<TResult, typeof schema>,
): GuestUsageRepository {
  return {
    async saveVisit(visit, day) {
      const save = (client: typeof db) => client.insert(visits).values(visit)
        .onConflictDoUpdate({ target: visits.code, set: visit });
      if (!day) { await save(db); return; }
      await db.transaction(async tx => {
        await save(tx);
        await tx.insert(entries).values({ day, code: visit.code, requests: 1 }).onConflictDoUpdate({
          target: [entries.day, entries.code], set: { requests: sql`${entries.requests} + 1` },
        });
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
          .where(and(isNull(visits.closed), gte(visits.lastSeen, activeSince))).groupBy(visits.mode),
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
      for (const { day, mode, status, n } of outcomes) {
        if (status === 'running') continue;
        (result.days[day] ??= dayTotals())[mode][status] = n;
        result[mode][status] += n;
      }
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
        q.source && eq(games.source, q.source), q.identity && eq(games.identity, q.identity),
        q.roster && eq(games.roster, q.roster), q.storytellerType && eq(games.storytellerType, q.storytellerType),
        q.status && eq(games.status, q.status),
        q.after && sql`(${games.startedAt}, ${games.gameId}) < (${q.after.at}, ${q.after.gameId})`,
      )).orderBy(desc(games.startedAt), desc(games.gameId)).limit(q.limit);
    },
    async recover(now) {
      await db.update(visits).set({ closed: 'restart' }).where(isNull(visits.closed));
      await db.update(games).set({ status: 'interrupted', endedAt: now }).where(eq(games.status, 'running'));
    },
    async prune(before) {
      await db.delete(visits).where(and(isNotNull(visits.closed), lt(visits.lastSeen, before)));
      await db.delete(games).where(lt(games.endedAt, before));
    },
  };
}
