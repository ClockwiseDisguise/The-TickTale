import { clockwisePlayers } from '../table/participants.js';
import {copyJournalEntry, resolveJournalViewer} from '../journal/index.js';
import { GameProjectionError, visibleVoteBalances } from './public-vote-balance.js';
export { GameProjectionError } from './public-vote-balance.js';
import type { Player } from '../domain/player.js';
import type { GameState } from '../domain/game-state.js';
import { UNLIMITED_VOTES } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import { journalEntriesFor } from '../journal/index.js';
import type { JournalViewer, JournalQueryOptions } from '../journal/index.js';
import type { PlayerGameView, PlayerKnownIdentity } from './player-view.js';
import type { GameViewFields, PublicGameView, PublicPlayerView } from './public-view.js';
import type { StorytellerGameView } from './storyteller-view.js';

/** 由已认证宿主构造；旁观者的可见性只取 GameState.setup。 */
export type GameViewer =
  | { readonly kind: 'storyteller' }
  | { readonly kind: 'player'; readonly seat: number }
  | { readonly kind: 'spectator' };

export type GameView = PublicGameView | PlayerGameView | StorytellerGameView;

export interface GameProjectionOptions extends JournalQueryOptions {
  /** 宿主持有的已送达身份快照；只读取当前查看者的座位。 */
  readonly playerKnowledge?: ReadonlyMap<number, PlayerKnownIdentity>;
  /**
   * 是否投影日志内容（缺省 true）。false 时跳过过滤与复制、返回空 `log`，
   * 供快照路径使用——日志改走 `session.journal` 的 offset 拉取。
   */
  readonly withJournal?: boolean;
  /**
   * 公开生死表（座位 → 桌面可见的存活状态）。提供时直接查表，缺省回退到
   * 重放公开的 `deathAnnounced` / `revivalAnnounced`。表里缺的座位按存活处理。
   */
  readonly publicAlive?: ReadonlyMap<number, boolean>;
}

/**
 * 纯只读投影，不运行插件或决策、不修改 GameState。
 *
 * 公开生死默认从完整的 public/deathAnnounced 与 public/revivalAnnounced 日志
 * 重建，开局座位默认存活；提供 `publicAlive` 时直接查表（增量维护的宿主
 * 路径）。afterSeq 只影响输出日志，`withJournal: false` 则完全不投影日志。玩家
 * 认知身份必须由宿主提供，未提供即未知。待决策与实时投票仍归宿主按权限
 * 另外投影。
 */
export function projectGameView(
  state: GameState,
  viewer: GameViewer,
  options: GameProjectionOptions = {},
): GameView {
  if (!viewer || !['storyteller', 'player', 'spectator'].includes(viewer.kind)) {
    throw new GameProjectionError('invalid game viewer');
  }
  if (viewer.kind === 'player' && (
    !Number.isSafeInteger(viewer.seat) || viewer.seat <= 0 ||
    !state.players.some((player) => player.seat === viewer.seat)
  )) {
    throw new GameProjectionError('invalid player seat');
  }
  const logViewer: JournalViewer = resolveJournalViewer(viewer, state.setup);
  const fields = projectFields(state, logViewer, options);
  const players = clockwisePlayers(state);

  if (viewer.kind === 'storyteller' || (logViewer.kind === 'spectator' && logViewer.fullTruth)) {
    return {
      ...fields,
      kind: 'storyteller',
      players: players.map((player) => {
        const status = statusOf(player);
        return {
          seat: player.seat,
          alive: player.alive,
          role: player.role,
          alignment: player.alignment,
          votes: player.votes === UNLIMITED_VOTES ? 'unlimited' : player.votes,
          status: { drunk: status.drunk, poisoned: status.poisoned },
        };
      }),
    };
  }

  const publicPlayers = projectPublicPlayers(state, players, options.publicAlive, viewer.kind === 'player' ? viewer.seat : undefined);
  if (viewer.kind === 'player') {
    const identity = options.playerKnowledge?.get(viewer.seat);
    return {
      ...fields,
      kind: 'player',
      players: publicPlayers,
      self: {
        seat: viewer.seat,
        identity: identity ? { role: identity.role, alignment: identity.alignment } : null,
      },
    };
  }
  return { ...fields, kind: 'public', players: publicPlayers };
}

function projectFields(
  state: GameState,
  viewer: JournalViewer,
  options: GameProjectionOptions,
): GameViewFields {
  const truth = viewer.kind === 'storyteller' || viewer.kind === 'spectator' && viewer.fullTruth;
  const conceal = !truth && state.dayState.tallyConcealed;
  return {
    gameId: state.gameId,
    phase: state.phase,
    dayNumber: state.dayNumber,
    status: state.status,
    verdict: state.verdict ? { winner: state.verdict.winner, reason: state.verdict.reason } : null,
    dayState: {
      ...(state.dayState.tallyConcealed ? {tallyConcealed: true} : {}),
      nominations: state.dayState.nominations.map(nomination => {
        const refs = {nominator: nomination.nominator, nominee: nomination.nominee};
        if (!truth && nomination.tallyConcealed) {
          return {...refs, visibility: nomination.visibility ?? 'blind', tallyConcealed: true};
        }
        return {...refs, votes: nomination.votes, result: nomination.result,
          ...(nomination.tallyConcealed ? {visibility: nomination.visibility, tallyConcealed: true} : {})};
      }),
      pendingExecution: conceal ? null : state.dayState.pendingExecution,
      dayEnded: state.dayState.dayEnded,
    },
    journal: options.withJournal === false ? [] : journalEntriesFor(state.journal, viewer, {
      ...options, privateSince: viewer.kind === 'player' ? state.seatEntrySeq?.[viewer.seat] : undefined,
    }).map(copyJournalEntry),
  };
}

function projectPublicPlayers(
  state: GameState,
  players: readonly Player[],
  publicAlive?: ReadonlyMap<number, boolean>,
  ownerSeat?: number,
): PublicPlayerView[] {
  const balances = visibleVoteBalances(state, publicAlive, ownerSeat);
  return players.map(player => {
    const balance = balances.get(player.seat)!;
    return balance === UNLIMITED_VOTES
      ? {seat: player.seat, alive: true}
      : {seat: player.seat, alive: false, deadVoteAvailable: balance > 0};
  });
}
