import type { GameStatsCount, GameStatsRepository, GameStatsSummary } from '@ticktale/accounts';
import type { Alignment } from '@ticktale/core';
import { eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/** 计数列在 PGlite 与 node-postgres 下都走 int4，显式 cast 避免回流字符串。 */
const games = sql<number>`count(*)::int`;
const wins = sql<number>`count(*) filter (where ${schema.accountGameResults.won})::int`;

export function createPostgresGameStatsRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): GameStatsRepository {
  const table = schema.accountGameResults;
  return {
    async record(result) {
      if (result.players.length === 0) return;
      await database.insert(table).values(result.players.map(player => ({
        accountId: player.accountId,
        gameId: result.gameId,
        role: player.role,
        alignment: player.alignment,
        won: player.won,
        playedAt: result.endedAt,
      }))).onConflictDoNothing();
    },
    async summary(accountId): Promise<GameStatsSummary> {
      const where = eq(table.accountId, accountId);
      const [totals, alignments, roles] = await Promise.all([
        database.select({ games, wins }).from(table).where(where),
        database.select({ alignment: table.alignment, games, wins }).from(table)
          .where(where).groupBy(table.alignment),
        database.select({ role: table.role, games, wins }).from(table)
          .where(where).groupBy(table.role),
      ]);
      const pick = (alignment: Alignment): GameStatsCount | undefined => {
        const row = alignments.find(candidate => candidate.alignment === alignment);
        return row ? { games: row.games, wins: row.wins } : undefined;
      };
      const good = pick('good');
      const evil = pick('evil');
      return {
        total: { games: totals[0]?.games ?? 0, wins: totals[0]?.wins ?? 0 },
        byAlignment: { ...(good ? { good } : {}), ...(evil ? { evil } : {}) },
        byRole: roles.map(row => ({ role: row.role, games: row.games, wins: row.wins })),
      };
    },
  };
}
