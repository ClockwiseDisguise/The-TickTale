import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { hasAnyMalady } from '../domain/status.js';
import type { PerceivedPlayer, PlayerRef, TruePlayer } from './player-ref.js';
import type { PerceiveReading } from './query-context.js';
import type { PerceiveQueryResponder } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** 查一个没人坐的座位、座位角色没注册，或登记答案引用了不存在的角色时抛出。 */
export class PerceiveQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PerceiveQueryError';
  }
}

export interface PerceiveResolverDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为被查玩家建出他自己的上下文，交给 `onPerceiveQuery` 应答者用。
   * 完整的 PluginContext 由引擎拼，所以这里不依赖具体上下文长什么样。
   * 只在插件确实写了应答者、且被查玩家自己清醒时才调用。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

/**
 * 处理一次角色/阵营查询，也就是 `ctx.query.perceive` 背后的运行时
 * （Architecture.md §8）。
 *
 * 宿主先从状态与注册表算出真相，再交给被查玩家自己的角色插件。给出去的
 * 答案是插件 `onPerceiveQuery` 的返回值，不是真相 —— 所以像"可能被当作
 * 别的角色/阵营"的能力，可以在这里改写。没写应答者，就把真相原样透传。
 *
 * 被查的一方自己醉/毒时，应答是"不需要玩家选择的判词"，按 §7 的唯一
 * 标准直接不生效：不调用 `onPerceiveQuery`，把真值原样交出去，也不建
 * 上下文。死亡不影响应答——间谍/陌客死后仍可能被当作别的角色。
 *
 * **一次能力结算建一个 resolver**。应答结果按（询问者, 座位, 当时角色,
 * 读取面）缓存在实例里，`candidates` 之后再 `perceive` 不会重复问说书人；
 * 真相与醉/毒直通的结果不缓存，照旧按查询时点读取。
 *
 * `reading` 决定这次查询读哪一面：角色/队伍与阵营是两条独立的裁定路径，
 * 各有各的缓存，互不覆盖。
 */
export type PerceiveResolver = (
  target: PlayerRef,
  reading: PerceiveReading,
  askerSeat?: number | null,
) => Promise<PerceivedPlayer>;

export function createPerceiveResolver(
  state: GameState,
  deps: PerceiveResolverDeps,
): PerceiveResolver {
  const answers = new Map<string, Promise<PerceivedPlayer>>();

  return async (target, reading, askerSeat = null) => {
    const player = findOccupied(state, target);
    const truth = truthOf(player, deps.registry);

    if (hasAnyMalady(player)) {
      return truth;
    }

    const respond = deps.registry.get(player.role)?.hooks.onPerceiveQuery;
    if (!respond) {
      return truth;
    }

    const key = `${askerSeat ?? 'host'}:${player.seat}:${player.role}:${reading}`;
    const cached = answers.get(key);
    if (cached) {
      return cached;
    }

    const pending = askResponder(
      player,
      truth,
      respond,
      reading,
      askerSeat,
      deps,
    ).catch((error: unknown) => {
      answers.delete(key);
      throw error;
    });
    answers.set(key, pending);
    return pending;
  };
}

async function askResponder(
  player: Player,
  truth: TruePlayer,
  respond: PerceiveQueryResponder,
  reading: PerceiveReading,
  askerSeat: number | null,
  deps: PerceiveResolverDeps,
): Promise<PerceivedPlayer> {
  const context = await deps.buildContext(player);
  const answer = await respond(context, { askerSeat, reading, truth });
  return validateAnswer(player, answer, deps.registry);
}

function validateAnswer(
  player: Player,
  answer: PerceivedPlayer,
  registry: CharacterRegistry,
): PerceivedPlayer {
  if (answer.seat !== player.seat) {
    throw new PerceiveQueryError(
      `perceive responder for seat ${player.seat} returned seat ${answer.seat}`,
    );
  }
  if (!registry.has(answer.role)) {
    throw new PerceiveQueryError(
      `perceive responder for seat ${player.seat} returned unregistered role ${answer.role}`,
    );
  }
  return answer;
}

function findOccupied(state: GameState, target: PlayerRef): Player {
  const player = findPlayer(state, target.seat);
  if (!player) {
    throw new PerceiveQueryError(`no player occupies seat ${target.seat}`);
  }
  return player;
}

/**
 * `ctx.query.truePerceive` 背后的真相通道：真实角色、队伍、阵营，什么
 * 应答者都不跑。
 *
 * 队伍从角色注册表取——`Player` 只存角色与阵营，队伍是角色的静态属性。
 */
export type TruePerceiveResolver = (target: PlayerRef) => Promise<TruePlayer>;

export function createTruePerceiveResolver(
  state: GameState,
  registry: CharacterRegistry,
): TruePerceiveResolver {
  return async (target) => truthOf(findOccupied(state, target), registry);
}

function truthOf(player: Player, registry: CharacterRegistry): TruePlayer {
  const role = registry.get(player.role);
  if (!role) {
    throw new PerceiveQueryError(
      `role ${player.role} of seat ${player.seat} is not registered`,
    );
  }
  return {
    seat: player.seat,
    role: player.role,
    team: role.team,
    alignment: player.alignment,
  };
}
