import { and, count, eq, getTableColumns, inArray, lt, ne, notExists, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { RoomHistoryRepository } from '../../room-history.js';
import * as schema from '../schema/index.js';

export function createPostgresRoomHistory<TResult extends PgQueryResultHKT>(
  db: PgDatabase<TResult, typeof schema>,
): RoomHistoryRepository {
  const { roomHistory: rooms, roomGames: games } = schema;
  const { search, ...columns } = getTableColumns(rooms);
  return {
    async save(row, gameIds) {
      if (!gameIds.length) {
        await db.insert(rooms).values(row).onConflictDoUpdate({ target: rooms.instanceId, set: row });
        return;
      }
      await db.transaction(async tx => {
        await tx.insert(rooms).values(row).onConflictDoUpdate({ target: rooms.instanceId, set: row });
        await tx.insert(games).values(gameIds.map((gameId, i) => ({ instanceId: row.instanceId, gameId, ordinal: i + 1 })))
          .onConflictDoNothing();
      });
    },
    async interruptActive() {
      await db.update(rooms).set({ status: 'interrupted' }).where(eq(rooms.status, 'active'));
    },
    async pruneGuests(before) {
      // 仅有对局证据的房间由档案过期驱动；实测生命周期按最后活动时间清理。
      await db.delete(rooms).where(and(rooms.hasGuests, or(
        and(inArray(rooms.status, ['closed', 'interrupted']), lt(rooms.lastSeen, before)),
        and(eq(rooms.status, 'archived'), notExists(db.select().from(games).where(eq(games.instanceId, rooms.instanceId)))),
      )));
    },
    async list({ query, kind, status, offset = 0, limit = 20 }) {
      const needle = query?.trim().toLowerCase();
      const where = and(status ? eq(rooms.status, status) : ne(rooms.status, 'active'),
        needle ? sql`strpos(${search}, ${needle}) > 0` : undefined,
        kind === 'guest' ? eq(rooms.hasGuests, true) : kind === 'account' ? eq(rooms.hasGuests, false)
          : kind === 'mixed' ? eq(rooms.mixed, true) : kind === 'ai' ? eq(rooms.hasAi, true)
          : kind === 'guest-only' ? and(eq(rooms.hasGuests, true), eq(rooms.mixed, false)) : undefined);
      const gameCounts = db.select({ instanceId: games.instanceId, total: count().as('game_total') })
        .from(games).groupBy(games.instanceId).as('game_counts');
      const [totals] = await db.select({
        total: count(),
        guests: sql<number>`count(*) filter (where ${rooms.hasGuests})`.mapWith(Number),
        mixed: sql<number>`count(*) filter (where ${rooms.mixed})`.mapWith(Number),
        ai: sql<number>`count(*) filter (where ${rooms.hasAi})`.mapWith(Number),
        games: sql<number>`coalesce(sum(${gameCounts.total}), 0)`.mapWith(Number),
      }).from(rooms).leftJoin(gameCounts, eq(gameCounts.instanceId, rooms.instanceId)).where(where);
      const page = await db.select(columns).from(rooms).where(where)
        .orderBy(sql`${rooms.lastSeen} desc nulls last`, rooms.instanceId).limit(limit).offset(offset);
      const links = page.length ? await db.select().from(games)
        .where(inArray(games.instanceId, page.map(row => row.instanceId))).orderBy(games.ordinal) : [];
      const { total, ...overview } = totals!;
      return { total, overview, rooms: page.map(row => ({ ...row,
        gameIds: links.filter(game => game.instanceId === row.instanceId).map(game => game.gameId),
      })) };
    },
  };
}
