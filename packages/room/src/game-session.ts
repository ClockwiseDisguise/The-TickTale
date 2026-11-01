import type {
  CharacterRegistry,
  Command,
  CommandResult,
  DecisionGateway,
  DecisionId,
  GameEngine,
  GameId,
  GameLoopResult,
  GameProjectionOptions,
  GameState,
  GameView,
  GameViewer,
  PendingDecision,
  PlayerKnownIdentity,
  RandomSource,
  RoomId,
  StartGameRequest,
} from '@ticktale/core';
import {
  createDecisionGateway,
  createGameEngine,
  projectGameView,
} from '@ticktale/core';

export interface GameSessionDeps {
  readonly roomId: RoomId;
  readonly gameId: GameId;
  readonly registry: CharacterRegistry;
  readonly random: RandomSource;
  /** 宿主可注入带持久化回调的网关；缺省用内存态实现。 */
  readonly gateway?: DecisionGateway;
  /** 开局前已经送达的身份快照（座位 → 认知身份）。 */
  readonly knowledge?: ReadonlyMap<number, PlayerKnownIdentity>;
}

/**
 * 一局对局的宿主侧持有物：引擎、决策等待管道与玩家已知身份。
 *
 * 房间层负责认证、账号→座位映射与串行队列；`dispatch()` 只接受已经由房间层
 * 构造好的命令。`project()` 永远读同一份身份快照，绝不回退到真实角色。
 * 引擎在发牌完成、首夜行动开始前经 `onDealt` 交付每个座位的认知身份，
 * 认知覆盖角色（酒鬼等）因此从发牌起就是伪装身份。
 */
export interface GameSession {
  readonly roomId: RoomId;
  readonly gameId: GameId;
  /** 开局后（含首夜挂起期间）可读；之前读取由引擎拒绝。 */
  readonly state: GameState;
  /** 当前挂起中的决策，按开立顺序；权限裁剪由房间层做。 */
  readonly pending: readonly PendingDecision[];
  /** 网关已封：终局或中止后不再接受答案或新决策。 */
  readonly closed: boolean;
  start(request: StartGameRequest): Promise<GameLoopResult>;
  dispatch(command: Command): Promise<CommandResult>;
  answer(decisionId: DecisionId, answer: unknown): void;
  abandon(decisionId: DecisionId): void;
  project(viewer: GameViewer, options?: GameProjectionOptions): GameView;
  /** 宿主在发牌、换角等送达点更新；座位以局内座位号为准。 */
  rememberIdentity(seat: number, identity: PlayerKnownIdentity): void;
  knownIdentity(seat: number): PlayerKnownIdentity | undefined;
  close(): void;
}

export function createGameSession(deps: GameSessionDeps): GameSession {
  const gateway = deps.gateway ?? createDecisionGateway();
  const knowledge = new Map<number, PlayerKnownIdentity>(deps.knowledge ?? []);
  const engine: GameEngine = createGameEngine({
    registry: deps.registry,
    gateway,
    random: deps.random,
    onDealt: (identities) => {
      for (const [seat, identity] of identities) {
        knowledge.set(seat, { role: identity.role, alignment: identity.alignment });
      }
    },
  });

  return {
    roomId: deps.roomId,
    gameId: deps.gameId,
    get state() {
      return engine.state;
    },
    get pending() {
      return gateway.pending();
    },
    get closed() {
      return gateway.closed;
    },
    start: (request) => engine.start(request),
    dispatch: (command) => engine.dispatch(command),
    answer: (decisionId, answer) => gateway.answer(decisionId, answer),
    abandon: (decisionId) => gateway.abandon(decisionId),
    project: (viewer, options = {}) => projectGameView(engine.state, viewer, {
      ...options,
      playerKnowledge: knowledge,
    }),
    rememberIdentity: (seat, identity) => {
      knowledge.set(seat, { role: identity.role, alignment: identity.alignment });
    },
    knownIdentity: (seat) => knowledge.get(seat),
    close: () => gateway.close(),
  };
}
