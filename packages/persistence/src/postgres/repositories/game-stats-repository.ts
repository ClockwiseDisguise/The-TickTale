import type { AccountId, GameId } from '@ticktale/core';
import type {
  GameDetail, GameHistory, GameHistoryEntry, GameResult, GameStatsCount, GameStatsRepository, GameStatsSummary,
  SetFavoriteResult,
} from '@ticktale/accounts';
import { MAX_FAVORITE_GAMES, MAX_RECENT_GAMES } from '@ticktale/accounts';
import { and, asc, desc, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

type Database<TResult extends PgQueryResultHKT> = PgDatabase<TResult, typeof schema>;
type Tx<TResult extends PgQueryResultHKT> = Parameters<Parameters<Database<TResult>['transaction']>[0]>[0];

/**
 * 共享对局记录 + 账号引用：game_records 每局一份，account_game_results 是
 * 账号指针并携带本人结果。写入时按最近 20 条裁剪非收藏引用，引用归零后
 * 同一事务删除共享记录；累计统计另存，不随窗口回退。
 */
export function createPostgresGameStatsRepository<TResult extends PgQueryResultHKT>(
  database: Database<TResult>,
): GameStatsRepository {
  const records = schema.accountGameResults;
  const gameRecords = schema.gameRecords;
  const participants = schema.gameParticipants;
  const statsTable = schema.accountStats;
  const roleTable = schema.accountRoleStats;

  const entryOf = (row: {
    gameId: GameId; role: string; alignment: 'good' | 'evil'; won: boolean; favorited: boolean; endedAt: number;
  }): GameHistoryEntry => ({
    gameId: row.gameId,
    role: row.role as GameHistoryEntry['role'],
    alignment: row.alignment,
    won: row.won,
    endedAt: row.endedAt,
    favorited: row.favorited,
  });

  const deleteOrphans = async (tx: Tx<TResult>, gameIds: readonly GameId[]): Promise<void> => {
    if (gameIds.length === 0) return;
    await tx.delete(gameRecords).where(and(
      inArray(gameRecords.gameId, [...gameIds]),
      notExists(tx.select({ one: sql`1` }).from(records).where(eq(records.gameId, gameRecords.gameId))),
    ));
  };

  /** 只裁非收藏引用：收藏可以落在最近窗口之外，这种情况不占最近 20 条的位置。 */
  const prune = async (tx: Tx<TResult>, accountId: AccountId): Promise<void> => {
    const ranked = await tx.select({
      gameId: records.gameId,
      rank: sql<number>`(row_number() over (order by ${gameRecords.endedAt} desc, ${records.gameId} desc))::int`,
      favorited: records.favorited,
    }).from(records)
      .innerJoin(gameRecords, eq(gameRecords.gameId, records.gameId))
      .where(eq(records.accountId, accountId));
    const evicted = ranked
      .filter(row => row.rank > MAX_RECENT_GAMES && !row.favorited)
      .map(row => row.gameId);
    if (evicted.length === 0) return;
    // 排名是快照；等锁后按最新行重估，避免删掉并发刚收藏的行（收藏数来自 setFavorite 的行锁）。
    await tx.delete(records).where(and(
      eq(records.accountId, accountId),
      inArray(records.gameId, evicted),
      eq(records.favorited, false),
    ));
    await deleteOrphans(tx, evicted);
  };

  const incrementCounters = async (tx: Tx<TResult>, player: GameResult['players'][number]): Promise<void> => {
    const good = player.alignment === 'good';
    const win = player.won ? 1 : 0;
    await tx.insert(statsTable).values({
      accountId: player.accountId,
      games: 1,
      wins: win,
      goodGames: good ? 1 : 0,
      goodWins: good ? win : 0,
      evilGames: good ? 0 : 1,
      evilWins: good ? 0 : win,
    }).onConflictDoUpdate({
      target: statsTable.accountId,
      set: {
        games: sql`${statsTable.games} + 1`,
        wins: sql`${statsTable.wins} + ${win}`,
        goodGames: sql`${statsTable.goodGames} + ${good ? 1 : 0}`,
        goodWins: sql`${statsTable.goodWins} + ${good ? win : 0}`,
        evilGames: sql`${statsTable.evilGames} + ${good ? 0 : 1}`,
        evilWins: sql`${statsTable.evilWins} + ${good ? 0 : win}`,
      },
    });
    await tx.insert(roleTable).values({
      accountId: player.accountId,
      role: player.role,
      games: 1,
      wins: win,
    }).onConflictDoUpdate({
      target: [roleTable.accountId, roleTable.role],
      set: {
        games: sql`${roleTable.games} + 1`,
        wins: sql`${roleTable.wins} + ${win}`,
      },
    });
  };

  return {
    async record(result) {
      if (result.players.length === 0) return;
      await database.transaction(async (tx) => {
        await tx.insert(gameRecords).values({
          gameId: result.gameId,
          winner: result.winner,
          endedAt: result.endedAt,
        }).onConflictDoNothing();
        // 快照与账号引用分开写：账号引用会被窗口裁剪，详情名单不能跟着缺人。
        await tx.insert(participants).values(result.players.map(player => ({
          gameId: result.gameId,
          seat: player.seat,
          accountId: player.accountId,
          displayName: player.displayName,
          role: player.role,
          alignment: player.alignment,
          won: player.won,
          alive: player.alive,
        }))).onConflictDoNothing();
        const inserted = await tx.insert(records).values(result.players.map(player => ({
          accountId: player.accountId,
          gameId: result.gameId,
          role: player.role,
          alignment: player.alignment,
          won: player.won,
          favorited: false,
        }))).onConflictDoNothing().returning({ accountId: records.accountId });
        if (inserted.length === 0) return;
        const players = new Map(result.players.map(player => [player.accountId, player] as const));
        for (const { accountId } of inserted) {
          const player = players.get(accountId);
          if (!player) continue;
          await incrementCounters(tx, player);
          await prune(tx, accountId);
        }
      });
    },
    async summary(accountId): Promise<GameStatsSummary> {
      const [totals] = await database.select().from(statsTable)
        .where(eq(statsTable.accountId, accountId)).limit(1);
      const roles = await database.select().from(roleTable).where(eq(roleTable.accountId, accountId));
      const good: GameStatsCount | undefined = totals && (totals.goodGames > 0 || totals.goodWins > 0)
        ? { games: totals.goodGames, wins: totals.goodWins } : undefined;
      const evil: GameStatsCount | undefined = totals && (totals.evilGames > 0 || totals.evilWins > 0)
        ? { games: totals.evilGames, wins: totals.evilWins } : undefined;
      return {
        total: { games: totals?.games ?? 0, wins: totals?.wins ?? 0 },
        byAlignment: { ...(good ? { good } : {}), ...(evil ? { evil } : {}) },
        byRole: roles.map(row => ({ role: row.role, games: row.games, wins: row.wins })),
      };
    },
    async history(accountId): Promise<GameHistory> {
      const selection = {
        gameId: records.gameId,
        role: records.role,
        alignment: records.alignment,
        won: records.won,
        favorited: records.favorited,
        endedAt: gameRecords.endedAt,
      };
      const order = [desc(gameRecords.endedAt), desc(records.gameId)];
      const [recent, favorites] = await Promise.all([
        database.select(selection).from(records)
          .innerJoin(gameRecords, eq(gameRecords.gameId, records.gameId))
          .where(eq(records.accountId, accountId))
          .orderBy(...order).limit(MAX_RECENT_GAMES),
        database.select(selection).from(records)
          .innerJoin(gameRecords, eq(gameRecords.gameId, records.gameId))
          .where(and(eq(records.accountId, accountId), eq(records.favorited, true)))
          .orderBy(...order),
      ]);
      return { recent: recent.map(entryOf), favorites: favorites.map(entryOf) };
    },
    async detail(accountId, gameId): Promise<GameDetail | undefined> {
      const [ref] = await database.select({ one: sql`1` }).from(records)
        .where(and(eq(records.accountId, accountId), eq(records.gameId, gameId))).limit(1);
      if (!ref) return undefined;
      const [[game], players] = await Promise.all([
        database.select({ winner: gameRecords.winner, endedAt: gameRecords.endedAt }).from(gameRecords)
          .where(eq(gameRecords.gameId, gameId)).limit(1),
        database.select({
          seat: participants.seat,
          displayName: participants.displayName,
          role: participants.role,
          alignment: participants.alignment,
          won: participants.won,
          alive: participants.alive,
        }).from(participants)
          .where(eq(participants.gameId, gameId))
          .orderBy(asc(participants.seat)),
      ]);
      if (!game) return undefined;
      return { gameId, winner: game.winner, endedAt: game.endedAt, players };
    },
    async setFavorite(accountId, gameId, favorited): Promise<SetFavoriteResult> {
      return database.transaction(async (tx) => {
        // 收藏切换按账号串行化：先按 gameId 固定顺序锁住该账号的引用行，再读状态与计数。
        // 否则两个并发收藏都读到 19 条会一起写入，上限失效；固定加锁顺序避免交叉等待。
        await tx.select({ one: sql`1` }).from(records)
          .where(eq(records.accountId, accountId))
          .orderBy(records.gameId)
          .for('update');
        const [current] = await tx.select({ favorited: records.favorited }).from(records)
          .where(and(eq(records.accountId, accountId), eq(records.gameId, gameId))).limit(1);
        if (!current) return 'not-found';
        if (current.favorited === favorited) return 'unchanged';
        if (favorited) {
          const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(records)
            .where(and(eq(records.accountId, accountId), eq(records.favorited, true)));
          if ((count?.value ?? 0) >= MAX_FAVORITE_GAMES) return 'limit-reached';
        }
        await tx.update(records).set({ favorited })
          .where(and(eq(records.accountId, accountId), eq(records.gameId, gameId)));
        if (!favorited) await prune(tx, accountId);
        return 'updated';
      });
    },
  };
}
