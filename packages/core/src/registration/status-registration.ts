import {recordGameEvent} from '../journal/index.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import type { PlayerStatus } from '../domain/status.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { activeGrantedAbilities, isAbilitySilenced } from '../plugin/ability-presence.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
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
  readonly getActionId?: () => string | undefined;
  readonly registry: CharacterRegistry;
  /**
   * 为被查玩家建出他自己的上下文，交给 `onStatusRegistration` 应答者用。
   * 完整的 PluginContext 由引擎拼，所以这里不依赖具体上下文长什么样。
   * 只在插件声明了应答者时调用；角色自己判断登记能力是否生效。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
  readonly buildGrantedContext?: (grant: GrantedAbility) => PluginContext | Promise<PluginContext>;
}


export type StatusRegistrationResolver = (
  target: PlayerRef,
  askerSeat?: number | null,
) => Promise<PlayerStatus>;

export function createStatusRegistrationResolver(
  state: GameState,
  deps: StatusRegistrationResolverDeps,
): StatusRegistrationResolver {
  const recorded=new Map<string,string>();
  return async (target, askerSeat = null) => {
    const player = findOccupied(state, target);
    const truth = statusOf(player);
    const respond = isAbilitySilenced(state, deps.registry, player.seat, player.role) ? undefined : deps.registry.get(player.role)?.hooks.onStatusRegistration;
    const grantedResponders = deps.buildGrantedContext
      ? activeGrantedAbilities(state, deps.registry, { seat: player.seat, allowDead: true })
        .map(grant => ({ grant, respond: deps.registry.get(grant.role)?.hooks.onStatusRegistration }))
        .filter((item): item is { grant: GrantedAbility; respond: NonNullable<typeof respond> } => !!item.respond)
      : [];
    if (!respond && grantedResponders.length === 0) {
      return truth;
    }

    let answer = truth;
    if (respond) {
      const context = await deps.buildContext(player);
      answer = await respond(context, { askerSeat, truth: answer });
    }
    for (const item of grantedResponders) {
      const context = await deps.buildGrantedContext!(item.grant);
      answer = await item.respond(context, { askerSeat, truth: answer });
    }
    const key=`${askerSeat}:${target.seat}`;
    const signature=JSON.stringify([truth,answer]);
    if (JSON.stringify(truth)!==JSON.stringify(answer) && recorded.get(key)!==signature) {
      const actionId = deps.getActionId?.();
      recordGameEvent(state,{...(actionId ? {actionId} : {}),audience:{kind:'truth'},event:{type:'registration.resolved',seat:target.seat,askerSeat,reading:'status',before:truth,after:answer}});
      recorded.set(key,signature);
    }
    return answer;
  };
}

function findOccupied(state: GameState, target: PlayerRef): Player {
  const player = findPlayer(state, target.seat);
  if (!player) {
    throw new StatusRegistrationError(`no player occupies seat ${target.seat}`);
  }
  return player;
}
