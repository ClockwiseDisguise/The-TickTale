import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { hasAnyMalady, statusOf } from '../domain/status.js';
import type { PlayerStatus } from '../domain/status.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** 查一个根本没人坐的座位时抛出。 */
export class StatusQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatusQueryError';
  }
}

export interface StatusResolverDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为被查玩家建出他自己的上下文，交给 `onStatusQuery` 应答者用。
   * 完整的 PluginContext 由引擎拼，所以这里不依赖具体上下文长什么样。
   * 只在插件确实写了应答者、且被查玩家自己清醒时才调用。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

/**
 * 处理一次状态查询，也就是 `ctx.query.status` 背后的运行时
 * （Architecture.md §7/§8）。
 *
 * 宿主先从状态里算出真实情况，再交给被查玩家自己的角色插件。给出去的答案是
 * 插件 `onStatusQuery` 的返回值，不是真相 —— 所以像"死了也可能登记成活人"
 * 的恶魔，可以在这里说谎。没写应答者，就把真相原样透传。
 *
 * 这一层只管"被查的一方"。询问者自己醉了/中了毒时，最终答案由状态包装层
 * 整个换成说书人生成的假值（Architecture.md §8 第 5 条，已拍板）——应答链
 * 照常运转，其结果只作说书人的参照。
 *
 * 被查的一方自己醉/毒时，应答是"不需要玩家选择的静默能力"，按 §7 的唯一
 * 标准直接不生效：不调用 `onStatusQuery`，把真值原样交出去（醉僵王不再登记
 * 成活人）。不询问也不建上下文——应答者里若调 `ctx.query.status`，会在
 * 说书人面前开出一个属于失效能力的决策点。
 */
export type StatusResolver = (
  target: PlayerRef,
  askerSeat?: number | null,
) => Promise<PlayerStatus>;

export function createStatusResolver(
  state: GameState,
  deps: StatusResolverDeps,
): StatusResolver {
  return async (target, askerSeat = null) => {
    const player = findOccupied(state, target);
    const truth = statusOf(player);
    if (hasAnyMalady(player)) {
      return truth;
    }
    const respond = deps.registry.get(player.role)?.hooks.onStatusQuery;
    if (!respond) {
      return truth;
    }

    const context = await deps.buildContext(player);
    return respond(context, { askerSeat, truth });
  };
}

function findOccupied(state: GameState, target: PlayerRef): Player {
  const player = findPlayer(state, target.seat);
  if (!player) {
    throw new StatusQueryError(`no player occupies seat ${target.seat}`);
  }
  return player;
}

/**
 * `ctx.query.trueStatus` 背后的真相通道：真实情况，什么登记规则都不套 ——
 * 也就是 `truePerceive` 在状态上的对应物，跟说书人视图投影用的是同一个来源
 * （`statusOf`）。
 *
 * 这条路上不跑任何应答者，所以插件想用 `status` 说谎，也改不动它。
 * 普通醉/毒不拦这条真值通道——糊弄只发生在对玩家的出口（Architecture.md
 * §8 已拍板）；拦截能力留给认知覆盖（酒鬼的妄想由修饰层维持）。
 *
 * "自己的真相"故意不单开通道：`ctx.self` 不带病状态，而
 * `query.status(ctx.self)` 得到的是经由自己应答者的登记视图，不是特权真相。
 */
export type TrueStatusResolver = (target: PlayerRef) => Promise<PlayerStatus>;

export function createTrueStatusResolver(state: GameState): TrueStatusResolver {
  return async (target) => statusOf(findOccupied(state, target));
}
