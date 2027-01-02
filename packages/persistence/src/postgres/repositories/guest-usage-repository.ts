import { and, between, count, countDistinct, desc, eq, exists, gt, gte, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { addGameCounts, dayTotals, guestTotals, visitorRow, type GuestUsageRepository } from '../../guest-usage.js';
import * as schema from '../schema/index.js';

const { guestVisits: visits, guestEntries: entries, gameRecords: games } = schema;
const joined = eq(entries.code, visits.code);
const operated = sql<number>`count(distinct ${entries.code}) filter(where ${entries.operated})`.mapWith(Number);
const dealtDay = sql<string>`to_char(to_timestamp(${games.startedAt} / 1000.0) at time zone 'Asia/Shanghai','YYYY-MM-DD')`;
const guestDeal = sql`${games.guestArchive} and ${games.deal}->'guest' is not null`;

export function createPostgresGuestUsage<TResult extends PgQueryResultHKT>(
  db: PgDatabase<TResult, typeof schema>,
): GuestUsageRepository {
  return {
    async readVisit(code) {
      const [visit] = await db.select().from(visits).where(eq(visits.code, code));
      return visit;
    },
    async saveVisit(visit, day, activeDay) {
      const save = (client: typeof db) => client.insert(visits).values(visit)
        .onConflictDoUpdate({ target: visits.code, set: visit });
      if (!day && !activeDay) { await save(db); return; }
      await db.transaction(async tx => {
        await save(tx);
        if (day && day !== activeDay) await tx.insert(entries).values({ day, code: visit.code }).onConflictDoNothing();
        if (activeDay) await tx.insert(entries).values({ day: activeDay, code: visit.code, operated: true })
          .onConflictDoUpdate({ target: [entries.day, entries.code], set: { operated: true } });
      });
    },
    async visits({ first, last, mode, query, limit, offset, hideBefore, operated: onlyOperated }) {
      const latest = db.select({ gameId: games.gameId, deal: games.deal, roomId: games.roomId, status: games.status,
        progress: games.progress, interruptionReason: games.interruptionReason }).from(games)
        .where(and(guestDeal, sql`(${games.deal}->'guest'->'codes') @> jsonb_build_array(${visits.code})`))
        .orderBy(desc(games.startedAt), sql`${games.gameId} collate "C" desc`).limit(1).as('latest');
      const recent = sql<number>`coalesce(${visits.lastActionAt}, ${visits.createdAt})`;
      const where = and(eq(visits.mode, mode),
        exists(db.select({ code: entries.code }).from(entries).where(and(joined, between(entries.day, first, last),
          onlyOperated ? eq(entries.operated, true) : undefined))),
        or(isNotNull(latest.gameId), and(isNull(visits.closed), gt(recent, hideBefore))),
        query ? or(...[visits.code, sql`case when ${latest.gameId} is null then ${visits.roomId} else ${latest.roomId} end`,
          sql`coalesce(${latest.deal}->>'scriptName', ${visits.scriptName})`].map(field =>
          sql`strpos(lower(${field}), lower(${query})) > 0`)) : undefined);
      const [items, [total]] = await Promise.all([
        db.select({ visit: visits, game: {
          gameId: latest.gameId, deal: latest.deal, roomId: latest.roomId, status: latest.status, progress: latest.progress,
          interruptionReason: latest.interruptionReason,
        } }).from(visits).leftJoinLateral(latest, sql`true`).where(where)
          .orderBy(desc(recent), desc(visits.code)).limit(limit).offset(offset),
        db.select({ n: count() }).from(visits).leftJoinLateral(latest, sql`true`).where(where),
      ]);
      return { items: items.map(row => visitorRow(row.visit, row.game)), total: total?.n ?? 0 };
    },
    async report({ first, last }, activeSince) {
      const range = between(entries.day, first, last);
      const [byDay, unique, outcomes, active] = await Promise.all([
        db.select({ mode: visits.mode, day: entries.day, sessions: count(), operated })
          .from(entries).innerJoin(visits, joined).where(range).groupBy(visits.mode, entries.day),
        db.select({ mode: visits.mode, sessions: countDistinct(entries.code), operated })
          .from(entries).innerJoin(visits, joined).where(range).groupBy(visits.mode),
        db.select({ day: dealtDay, mode: games.source, status: games.status, reason: games.interruptionReason, n: count() })
          .from(games).where(and(guestDeal, gte(games.startedAt, Date.parse(first + 'T00:00:00+08:00')),
            lt(games.startedAt, Date.parse(last + 'T00:00:00+08:00') + 86_400_000)))
          .groupBy(dealtDay, games.source, games.status, games.interruptionReason),
        db.select({ mode: visits.mode, n: count() }).from(visits)
          .where(and(isNull(visits.closed), gte(visits.lastActionAt, activeSince))).groupBy(visits.mode),
      ]);
      const result = guestTotals();
      for (const row of byDay) {
        const daily = (result.days[row.day] ??= dayTotals())[row.mode];
        daily.operated = row.operated;
        daily.sessions = row.sessions;
      }
      for (const row of unique) {
        result[row.mode].sessions = row.sessions;
        result[row.mode].operated = row.operated;
      }
      for (const row of active) result[row.mode].active = row.n;
      for (const { day, mode, status, n, reason } of outcomes) {
        if (mode === 'room' || mode === 'live-storytelling') addGameCounts(result, day, mode, status, n, reason);
      }
      return result;
    },
    async recover(protectedCodes = []) {
      await db.update(visits).set({ closed: 'restart' })
        .where(and(isNull(visits.closed), notInArray(visits.code, [...protectedCodes])));
    },
    async prune(before) {
      await db.delete(visits).where(and(isNotNull(visits.closed), lt(visits.lastSeen, before)));
      // 旧版操作明细只按原保留期限清理，不再写入。
      await db.execute(sql`delete from admin_activity where at < ${before}`);
    },
  };
}
