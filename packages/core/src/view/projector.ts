import type { GameState } from '../domain/game-state.js';
import { UNLIMITED_VOTES } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import type { GameLogEntry } from '../log/log-entry.js';
import { visibleLogEntries } from '../log/log-view.js';
import type { LogViewer, VisibleLogOptions } from '../log/log-view.js';
import type { PlayerGameView, PlayerKnownIdentity } from './player-view.js';
import type { GameViewFields, PublicGameView, PublicPlayerView } from './public-view.js';
import type { StorytellerGameView } from './storyteller-view.js';

/** 由已认证宿主构造；旁观者的可见性只取 GameState.setup。 */
export type GameViewer =
  | { readonly kind: 'storyteller' }
  | { readonly kind: 'player'; readonly seat: number }
  | { readonly kind: 'spectator' };

export type GameView = PublicGameView | PlayerGameView | StorytellerGameView;

export class GameProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameProjectionError';
  }
}

export interface GameProjectionOptions extends VisibleLogOptions {
  /** 宿主持有的已送达身份快照；只读取当前查看者的座位。 */
  readonly playerKnowledge?: ReadonlyMap<number, PlayerKnownIdentity>;
}

/**
 * 纯只读投影，不运行插件或决策、不修改 GameState。
 *
 * 公开生死从完整的 public/deathAnnounced 与 public/revivalAnnounced 日志
 * 重建，开局座位默认存活；afterSeq 只影响输出日志。玩家认知身份必须由
 * 宿主提供，未提供即未知。待决策与实时投票仍归宿主按权限另外投影。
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
  const logViewer: LogViewer = viewer.kind === 'spectator'
    ? { kind: 'spectator', fullTruth: state.setup.spectatorVisibility === 'storyteller' }
    : viewer;
  const fields = projectFields(state, logViewer, options);
  const players = [...state.players].sort((a, b) => a.seat - b.seat);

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

  const publicPlayers = projectPublicPlayers(state);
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
  viewer: LogViewer,
  options: VisibleLogOptions,
): GameViewFields {
  return {
    gameId: state.gameId,
    phase: state.phase,
    dayNumber: state.dayNumber,
    status: state.status,
    verdict: state.verdict ? { winner: state.verdict.winner, reason: state.verdict.reason } : null,
    dayState: {
      nominations: state.dayState.nominations.map((nomination) => ({
        nominator: nomination.nominator,
        nominee: nomination.nominee,
        votes: nomination.votes,
        result: nomination.result,
      })),
      pendingExecution: state.dayState.pendingExecution,
      dayEnded: state.dayState.dayEnded,
    },
    log: visibleLogEntries(state.log, viewer, options).map(copyLogEntry),
  };
}

function projectPublicPlayers(state: GameState): PublicPlayerView[] {
  const life = new Map(state.players.map((player) => [player.seat, true]));
  for (const entry of state.log.entries) {
    if (entry.visibility.scope !== 'public') continue;
    if (entry.type !== 'deathAnnounced' && entry.type !== 'revivalAnnounced') continue;
    const seat = entry.data.seat;
    if (typeof seat !== 'number' || !Number.isSafeInteger(seat) || !life.has(seat)) {
      throw new GameProjectionError('invalid public life announcement');
    }
    life.set(seat, entry.type === 'revivalAnnounced');
  }
  return [...life].sort(([a], [b]) => a - b).map(([seat, alive]) => ({ seat, alive }));
}

/** 元数据按白名单复制；载荷是 JSON 值（`LogData`），按写侧可见性纪律保留并深复制。 */
function copyLogEntry(entry: GameLogEntry): GameLogEntry {
  return {
    seq: entry.seq,
    day: entry.day,
    phase: entry.phase,
    type: entry.type,
    source: entry.source.actor === 'plugin'
      ? { actor: 'plugin', seat: entry.source.seat }
      : { actor: 'engine' },
    visibility: entry.visibility.scope === 'player'
      ? { scope: 'player', seat: entry.visibility.seat }
      : { scope: entry.visibility.scope },
    data: structuredClone(entry.data),
  };
}
