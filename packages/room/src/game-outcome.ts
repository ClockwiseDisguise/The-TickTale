import type { AccountId, Alignment, GameId, RoleId } from '@ticktale/core';

/** 终局时每个入座账号的真实身份与胜负；座位号只用于关联，不进入统计。 */
export interface FinishedGamePlayer {
  readonly accountId: AccountId;
  readonly seat: number;
  /** 终局写入的昵称快照，取自房间成员入房时的昵称；账号改名或停用后，历史对局详情仍显示当时的名字。 */
  readonly displayName: string;
  readonly role: RoleId;
  readonly alignment: Alignment;
  readonly won: boolean;
  readonly alive: boolean;
}

/** 房间层向宿主报告的一局最终结果。 */
export interface FinishedGame {
  readonly gameId: GameId;
  readonly winner: Alignment;
  readonly reason: string;
  readonly endedAt: number;
  readonly players: readonly FinishedGamePlayer[];
}
