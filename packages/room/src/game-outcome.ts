import type { AccountId, Alignment, GameId, RoleId } from '@ticktale/core';

/** 终局时每个入座账号的真实身份与胜负；座位号只用于关联，不进入统计。 */
export interface FinishedGamePlayer {
  readonly accountId: AccountId;
  readonly seat: number;
  readonly role: RoleId;
  readonly alignment: Alignment;
  readonly won: boolean;
}

/** 房间层向宿主报告的一局最终结果。 */
export interface FinishedGame {
  readonly gameId: GameId;
  readonly winner: Alignment;
  readonly reason: string;
  readonly endedAt: number;
  readonly players: readonly FinishedGamePlayer[];
}
