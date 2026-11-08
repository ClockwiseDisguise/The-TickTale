import type { AccountId, Alignment, GameId, RoleId } from '@ticktale/core';

/** 一局中某个账号的最终身份与结果；由房间层在终局时提供。 */
export interface GamePlayerResult {
  readonly accountId: AccountId;
  readonly role: RoleId;
  readonly alignment: Alignment;
  readonly won: boolean;
}

/** 一局已结束的对局，只保留统计所需的字段。 */
export interface GameResult {
  readonly gameId: GameId;
  readonly winner: Alignment;
  readonly endedAt: number;
  readonly players: readonly GamePlayerResult[];
}

/** 原始计数；胜率由消费方按 wins / games 自行换算。 */
export interface GameStatsCount {
  readonly games: number;
  readonly wins: number;
}

export interface GameStatsSummary {
  readonly total: GameStatsCount;
  readonly byAlignment: Readonly<Partial<Record<Alignment, GameStatsCount>>>;
  readonly byRole: readonly (GameStatsCount & { readonly role: RoleId })[];
}

/** 空维度补齐后的对外统计。 */
export interface AccountStats {
  readonly total: GameStatsCount;
  readonly byAlignment: Readonly<Record<Alignment, GameStatsCount>>;
  readonly byRole: readonly (GameStatsCount & { readonly role: RoleId })[];
}

/**
 * 对局战绩账本：按 (accountId, gameId) 幂等写入，重复结束同一局不会重复计数。
 * 统计在读取时按阵营与角色聚合。
 */
export interface GameStatsRepository {
  record(result: GameResult): Promise<void>;
  summary(accountId: AccountId): Promise<GameStatsSummary>;
}

export interface GameStatsService {
  recordGame(result: GameResult): Promise<void>;
  getStats(accountId: AccountId): Promise<AccountStats>;
}

/** 统计口径集中在账号包，仓库只负责存取与分组。 */
export function createGameStatsService(repository: GameStatsRepository): GameStatsService {
  return {
    recordGame: result => repository.record(result),
    async getStats(accountId) {
      const summary = await repository.summary(accountId);
      return {
        total: summary.total,
        byAlignment: {
          good: summary.byAlignment.good ?? { games: 0, wins: 0 },
          evil: summary.byAlignment.evil ?? { games: 0, wins: 0 },
        },
        byRole: [...summary.byRole].sort((left, right) => right.games - left.games || left.role.localeCompare(right.role)),
      };
    },
  };
}
