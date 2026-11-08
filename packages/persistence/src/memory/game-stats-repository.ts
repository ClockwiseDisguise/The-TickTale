import type { AccountId, Alignment, RoleId } from '@ticktale/core';
import type { GameResult, GameStatsCount, GameStatsRepository, GameStatsSummary } from '@ticktale/accounts';

/** 单进程内存账本，只用于开发和测试；主键语义与数据库实现一致。 */
export function createInMemoryGameStatsRepository(): GameStatsRepository {
  const byAccount = new Map<AccountId, Map<string, { role: RoleId; alignment: Alignment; won: boolean }>>();
  return {
    async record(result: GameResult) {
      for (const player of result.players) {
        let games = byAccount.get(player.accountId);
        if (!games) {
          games = new Map();
          byAccount.set(player.accountId, games);
        }
        if (games.has(result.gameId)) continue;
        games.set(result.gameId, { role: player.role, alignment: player.alignment, won: player.won });
      }
    },
    async summary(accountId): Promise<GameStatsSummary> {
      let totalGames = 0;
      let totalWins = 0;
      const alignments = new Map<Alignment, { games: number; wins: number }>();
      const roles = new Map<RoleId, { role: RoleId; games: number; wins: number }>();
      for (const game of byAccount.get(accountId)?.values() ?? []) {
        totalGames += 1;
        if (game.won) totalWins += 1;
        const alignment = alignments.get(game.alignment) ?? { games: 0, wins: 0 };
        alignments.set(game.alignment, {
          games: alignment.games + 1,
          wins: alignment.wins + (game.won ? 1 : 0),
        });
        const role = roles.get(game.role) ?? { role: game.role, games: 0, wins: 0 };
        roles.set(game.role, { role: game.role, games: role.games + 1, wins: role.wins + (game.won ? 1 : 0) });
      }
      const byAlignment: { good?: GameStatsCount; evil?: GameStatsCount } = {};
      const good = alignments.get('good');
      const evil = alignments.get('evil');
      if (good) byAlignment.good = good;
      if (evil) byAlignment.evil = evil;
      return {
        total: { games: totalGames, wins: totalWins },
        byAlignment,
        byRole: [...roles.values()],
      };
    },
  };
}
