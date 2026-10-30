import type { NominationOutcome } from '../day/nomination.js';
import { createDeathResolver } from '../death/death-resolver.js';
import type { DeathResolver } from '../death/death-resolver.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { UNLIMITED_VOTES } from '../domain/player.js';
import type { GameVerdict } from '../plugin/hooks.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { PluginState } from '../plugin/plugin-state.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { RandomSource } from '../ports/random-source.js';
import { assertValidSetup } from '../rules/setup.js';
import { assertCommand } from './command.js';
import type { Command, CommandType } from './command.js';
import { createContextFactory } from './context.js';
import type { ContextFactory } from './context.js';
import type { StartGameRequest } from './game-options.js';
import { initialAlignment } from './game-options.js';
import { createGameLoop } from './game-loop.js';
import type { GameLoop, GameLoopResult, WinCheckpoint } from './game-loop.js';

/**
 * 引擎门面自身的生命周期错误：在 `start()` 之前调用 `dispatch()`，或对同一
 * 引擎重复开局。命令层、阶段机与下游模块的错误不在这里包装 ——
 * `CommandError` / `PhaseTransitionError` / `GameLoopError`、`SetupError`
 * 以及插件错误都原样上抛（Architecture.md §9）。
 */
export class GameEngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameEngineError';
  }
}

/** 一次命令新增日志条目的 seq 区间；命令没有写日志时为 null。 */
export interface CommandLogRange {
  readonly from: number;
  readonly to: number;
}

/**
 * `dispatch()` 的结果（Architecture.md §9-1 / §9-5）。
 *
 * 本阶段没有领域事件流与 `view()` 门面：宿主靠这里的日志区间与权威状态
 * 快照（`engine.state`）自己投影，投影器已独立落在 `core/view/`。
 */
export interface CommandResult {
  readonly type: CommandType;
  readonly ended: boolean;
  readonly verdict: GameVerdict | null;
  readonly checkpoints: readonly WinCheckpoint[];
  /**
   * 本次命令新追加的日志条目区间。完全没写日志的命令（如
   * `endNominations`）为 null；终局命令也可能补写公开生死公告，因此区间
   * 不一定为空。范围按 `seq` 闭区间给出，宿主可直接拿去投影增量日志。
   */
  readonly logSeq: CommandLogRange | null;
  /** 仅 `nominate` 有：这次提名走完计票后的完整结果。 */
  readonly nomination?: NominationOutcome;
}

export interface GameEngineDeps {
  readonly registry: CharacterRegistry;
  /** 一局一个的决策等待管道；由房间层持有并绑定通信层。 */
  readonly gateway: DecisionGateway;
  readonly random: RandomSource;
}

/**
 * 一局游戏的唯一门面（Architecture.md §9「引擎门面」）。
 *
 * - `start(request)` 校验开局配置、构造权威状态与按座位的插件状态容器，
 *   接上死亡管道、上下文工厂与主循环，然后跑完首夜。
 * - `dispatch(command)` 是命令的唯一入口：先过 `assertCommand`，再交给
 *   主循环执行。返回值为本次写入的日志区间与检查点结论。
 * - `state` 是已提交的权威状态快照，`start()` 之前读取是编程错误；宿主可
 *   拿它调用 `projectGameView`，但不能直接把它发给客户端。
 *
 * 门面不排队：`dispatch()` 返回 Promise，串行性与单写者由房间命令队列保证
 * （ProjectStructure.md §15-3）。
 */
export interface GameEngine {
  readonly state: GameState;
  /** 开局入口：只在第一次调用时有效，负责初始化并跑完首夜。 */
  start(request: StartGameRequest): Promise<GameLoopResult>;
  dispatch(command: Command): Promise<CommandResult>;
}

export function createGameEngine(deps: GameEngineDeps): GameEngine {
  const { registry, gateway, random } = deps;

  let state: GameState | null = null;
  let loop: GameLoop | null = null;

  const requireStarted = (): { state: GameState; loop: GameLoop } => {
    if (!state || !loop) {
      throw new GameEngineError('game has not started; call start() first');
    }
    return { state, loop };
  };

  const start = async (request: StartGameRequest): Promise<GameLoopResult> => {
    if (state !== null) {
      throw new GameEngineError('game has already started');
    }

    const created = createInitialState(request, registry);
    const pluginStates = new Map<number, PluginState>(
      created.players.map((player) => [player.seat, {}]),
    );

    // 死亡管道与上下文工厂互相引用：管道要构建插件上下文，上下文里的
    // `ctx.kill` 又要回到管道。构建期不触发任何钩子，所以先挂一个闭包，
    // 等工厂建好后再由它读到真正的实例。
    let contexts!: ContextFactory;
    const deathResolver: DeathResolver = createDeathResolver(created, {
      registry,
      buildContext: (player) => contexts.buildContext(player),
    });
    contexts = createContextFactory({
      state: created,
      registry,
      gateway,
      random,
      deathResolver,
      pluginStates,
    });

    const gameLoop = createGameLoop({
      state: created,
      registry,
      gateway,
      deathResolver,
      contexts,
    });

    // 首夜可能在决策点挂起；状态与循环先就位，宿主在等待期间仍能读到
    // 已初始化的权威状态。
    state = created;
    loop = gameLoop;
    return gameLoop.start();
  };

  const dispatch = async (command: Command): Promise<CommandResult> => {
    const started = requireStarted();
    assertCommand(started.state, command);

    const before = started.state.log.entries.length;
    let result: GameLoopResult;
    let nomination: NominationOutcome | undefined;

    switch (command.type) {
      case 'enterDay':
        result = await started.loop.enterDay();
        break;
      case 'enterNight':
        result = await started.loop.enterNight();
        break;
      case 'nominate':
        nomination = await started.loop.nominate({
          nominator: command.actor.seat,
          nominee: command.nominee,
        });
        result = snapshot(started.state, []);
        break;
      case 'endNominations':
        result = await started.loop.endNominations();
        break;
      case 'publicClaim':
        result = await started.loop.publicClaim({
          player: command.actor.seat,
          claim: command.claim,
        });
        break;
      case 'storytellerKill':
        result = await started.loop.storytellerKill(command.target);
        break;
      case 'forceEnd':
        result = started.loop.forceEnd({
          winner: command.winner,
          reason: command.reason,
        });
        break;
      default: {
        const unhandled: never = command;
        throw new GameEngineError(`unhandled command type: ${String(unhandled)}`);
      }
    }

    return {
      type: command.type,
      ended: result.ended,
      verdict: result.verdict,
      checkpoints: result.checkpoints,
      logSeq: appendedRange(started.state, before),
      ...(nomination ? { nomination } : {}),
    };
  };

  return {
    get state() {
      return requireStarted().state;
    },
    start,
    dispatch,
  };
}

/**
 * 校验开局配置并构造权威状态（Architecture.md §9-2 / game-options.ts）。
 *
 * 房间层负责角色预设与分发，这里只做一次性校验：`StartGameRequest` 的
 * `script` / `seats` 结构上就是 `SetupRequest`，直接交给 `assertValidSetup`。
 * 座位表按座位号排序后落进状态（座位序是能力语义的一部分）；阵营按角色
 * 团队填默认值，座位显式给出的原样采用、不校验一致性。
 */
function createInitialState(
  request: StartGameRequest,
  registry: CharacterRegistry,
): GameState {
  assertValidSetup(
    {
      script: request.script,
      seats: request.seats,
      outsiderChoices: request.outsiderChoices,
    },
    { registry },
  );

  const players: Player[] = [...request.seats]
    .sort((left, right) => left.seat - right.seat)
    .map((seat) => {
      const plugin = registry.get(seat.role);
      return {
        seat: seat.seat,
        role: seat.role,
        alignment: initialAlignment(plugin!.team, seat.alignment),
        alive: true,
        votes: UNLIMITED_VOTES,
        status: { layers: [] },
      };
    });

  return {
    gameId: request.gameId,
    players,
    setup: { spectatorVisibility: request.options.spectatorVisibility },
    phase: 'night',
    dayNumber: 0,
    status: 'running',
    verdict: null,
    dayState: { nominations: [], pendingExecution: null },
    log: { entries: [], sealed: false },
  };
}

function snapshot(
  state: GameState,
  checkpoints: readonly WinCheckpoint[],
): GameLoopResult {
  return {
    ended: state.status === 'ended',
    verdict: state.verdict,
    checkpoints: [...checkpoints],
  };
}

/**
 * 从追加前的条目数截出本次命令写入的 seq 区间。`seq` 由日志层连续盖戳，
 * 但这里按实际条目取首尾，不假设起始值。
 */
function appendedRange(state: GameState, before: number): CommandLogRange | null {
  const entries = state.log.entries;
  if (entries.length === before) {
    return null;
  }
  return {
    from: entries[before]!.seq,
    to: entries[entries.length - 1]!.seq,
  };
}
