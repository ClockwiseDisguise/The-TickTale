import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import type { PlayerStatus } from '../domain/status.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** 查一个根本没人坐的座位时抛出。 */
export class StatusRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatusRegistrationError';
  }
}

export interface StatusRegistrationResolverDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为被查玩家建出他自己的上下文，交给 `onStatusRegistration` 应答者用。
   * 完整的 PluginContext 由引擎拼，所以这里不依赖具体上下文长什么样。
   * 只在插件声明了应答者时调用；角色自己判断登记能力是否生效。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}


export type StatusRegistrationResolver = (
  target: PlayerRef,
  askerSeat?: number | null,
) => Promise<PlayerStatus>;

export function createStatusRegistrationResolver(
  state: GameState,
  deps: StatusRegistrationResolverDeps,
): StatusRegistrationResolver {
  return async (target, askerSeat = null) => {
    const player = findOccupied(state, target);
    const truth = statusOf(player);
    const respond = deps.registry.get(player.role)?.hooks.onStatusRegistration;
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
    throw new StatusRegistrationError(`no player occupies seat ${target.seat}`);
  }
  return player;
}
