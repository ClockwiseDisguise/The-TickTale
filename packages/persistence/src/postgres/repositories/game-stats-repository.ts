import type { AccountId, GameId } from '@ticktale/core';
import type {
  GameDetail, GameHistory, GameHistoryEntry, GameJournalRead, GameResult, GameStatsCount, GameStatsRepository,
  GameStatsSummary, SetFavoriteResult,
} from '@ticktale/accounts';
import { MAX_FAVORITE_GAMES, MAX_RECENT_GAMES } from '@ticktale/accounts';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  ALL_CONFIRMED_PARTICIPANT_FIELDS, archiveOutcome, archiveParticipantUpdate, archiveUpdate, resultArchive, resultArchiveEvents,
} from '../../game-archive.js';
import { journalPage, journalPageSize } from '../../journal-page.js';
import * as schema from '../schema/index.js';

type Database<TResult extends PgQueryResultHKT> = PgDatabase<TResult, typeof schema>;
type Tx<TResult extends PgQueryResultHKT> = Parameters<Parameters<Database<TResult>['transaction']>[0]>[0];

/** 单条日志上限 64KB，整局一次插入可能撑爆单条语句，按批写入。 */
const JOURNAL_INSERT_BATCH = 500;

/**
 * 共享对局记录 + 账号引用：game_records 每局一份，account_game_results 是
 * 账号指针并携带本人结果。写入时按最近 20 条裁剪非收藏引用，
 * 共享档案与累计统计均不随窗口裁剪。
 */
export function createPostgresGameStatsRepository<TResult extends PgQueryResultHKT>(
  database: Database<TResult>,
): GameStatsRepository {
  const records = schema.accountGameResults;
  const gameRecords = schema.gameRecords;
  const journalEntries = schema.gameJournalEntries;
  const participants = schema.gameParticipants;
  const statsTable = schema.accountStats;
  const roleTable = schema.accountRoleStats;

  const entryOf = (row: {
    gameId: GameId; role: string; alignment: 'good' | 'evil'; won: boolean; favorited: boolean; endedAt: number | null;
  }): GameHistoryEntry => ({
    gameId: row.gameId,
    role: row.role as GameHistoryEntry['role'],
    alignment: row.alignment,
    won: row.won,
    // 同一事务在插入账号引用前写入结束时间。
    endedAt: row.endedAt!,
    favorited: row.favorited,
  });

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
        const [newArchive] = await tx.insert(gameRecords).values({
          gameId: result.gameId,
          winner: result.winner,
          endedAt: result.endedAt,
          revealed: true,
          incomplete: true,
        }).onConflictDoNothing().returning({ gameId: gameRecords.gameId });
        // 终局和统计确认共享同一行锁。记录真实结束结果，同时保留独立的揭示状态。
        const [game] = await tx.select().from(gameRecords).where(eq(gameRecords.gameId, result.gameId)).for('update');
        if (!game || game.roster !== 'human' || game.statsRecorded) return;
        const archiveActors = newArchive ? [] : await tx.select().from(schema.gameArchiveParticipants)
          .where(eq(schema.gameArchiveParticipants.gameId, result.gameId));
        const outcome = archiveOutcome(result, archiveActors);
        await tx.update(gameRecords).set({ ...archiveUpdate(game, outcome), statsRecorded: true })
          .where(eq(gameRecords.gameId, result.gameId));
        if (newArchive) {
          const archive = resultArchive(result);
          const results = new Map(result.players.map(player => [player.accountId, player]));
          await tx.insert(schema.gameArchiveParticipants).values(archive.participants.map(actor => {
            const { role, alignment, won, alive } = results.get(actor.accountId!)!;
            return { ...actor, gameId: result.gameId, role, alignment, won, alive, confirmedFields: ALL_CONFIRMED_PARTICIPANT_FIELDS };
          }));
          const entries = resultArchiveEvents(result).map(event => ({ ...event, gameId: result.gameId }));
          for (let index = 0; index < entries.length; index += JOURNAL_INSERT_BATCH) {
            await tx.insert(schema.gameArchiveEvents).values(entries.slice(index, index + JOURNAL_INSERT_BATCH));
          }
        } else {
          const actorById = new Map(archiveActors.map(actor => [actor.actorId, actor]));
          for (const update of outcome.participants) {
            const actor = actorById.get(update.actorId)!;
            await tx.update(schema.gameArchiveParticipants).set(archiveParticipantUpdate(actor, update, true))
              .where(and(eq(schema.gameArchiveParticipants.gameId, result.gameId),
                eq(schema.gameArchiveParticipants.actorId, update.actorId)));
          }
        }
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
        const rows = result.journal.map(entry => ({ gameId: result.gameId, seq: entry.seq, entry }));
        for (let index = 0; index < rows.length; index += JOURNAL_INSERT_BATCH) {
          await tx.insert(journalEntries).values(rows.slice(index, index + JOURNAL_INSERT_BATCH)).onConflictDoNothing();
        }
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
        for (const { accountId } of inserted.sort((left, right) => left.accountId.localeCompare(right.accountId))) {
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
      if (!game?.winner || game.endedAt === null) return undefined;
      return { gameId, winner: game.winner, endedAt: game.endedAt, players };
    },
    async journal(viewerId, ownerId, gameId, afterSeq, limit): Promise<GameJournalRead> {
      const [ref] = await database.select({ one: sql`1` }).from(records)
        .where(and(eq(records.accountId, ownerId), eq(records.gameId, gameId))).limit(1);
      if (!ref) return 'not-found';
      // 本人豁免参与者校验：兼容参与者快照表出现之前结束的旧局。
      if (viewerId !== ownerId) {
        const [participant] = await database.select({ one: sql`1` }).from(participants)
          .where(and(eq(participants.gameId, gameId), eq(participants.accountId, viewerId))).limit(1);
        if (!participant) return 'forbidden';
      }
      const rows = await database.select({ entry: journalEntries.entry }).from(journalEntries)
        .where(and(eq(journalEntries.gameId, gameId), gt(journalEntries.seq, afterSeq)))
        .orderBy(asc(journalEntries.seq))
        .limit(journalPageSize(limit) + 1);
      return journalPage(rows.map(row => row.entry), limit);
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
