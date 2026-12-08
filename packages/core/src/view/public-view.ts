import type { GameStatus, NominationRecord } from '../domain/game-state.js';
import type { GameId } from '../domain/ids.js';
import type { Phase } from '../domain/phase.js';
import type { JournalEntry } from '../journal/index.js';
import type { GameVerdict } from '../plugin/hooks.js';

/** 桌面已经公开的座位信息；alive 不代表服务端当前真实生死。 */
export interface PublicPlayerView {
  /** Present for publicly dead seats. Concealed expenditure becomes public at day close. */
  readonly deadVoteAvailable?: boolean;
  readonly seat: number;
  readonly alive: boolean;
}

export type PublicNomination = NominationRecord | {
  readonly nominator: number;
  readonly nominee: number;
  readonly visibility: import('../day/policy.js').VoteVisibility;
  readonly tallyConcealed: true;
  readonly votes?: never;
  readonly result?: never;
};

export interface PublicDayView {
  readonly tallyConcealed?: true;
  readonly nominations: readonly PublicNomination[];
  readonly pendingExecution: number | null;
  /** 白天是否已收尾、等待说书人开夜；公开信息，宿主据此渲染准备窗口。 */
  readonly dayEnded: boolean;
}

/** 各视角共享的字段；日志内容由查看者权限决定。 */
export interface GameViewFields {
  readonly gameId: GameId;
  readonly phase: Phase;
  readonly dayNumber: number;
  readonly status: GameStatus;
  readonly verdict: GameVerdict | null;
  readonly dayState: PublicDayView;
  readonly journal: readonly JournalEntry[];
}

export interface PublicGameView extends GameViewFields {
  readonly kind: 'public';
  readonly players: readonly PublicPlayerView[];
}
