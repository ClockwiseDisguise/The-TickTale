import { findPlayer, type GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import { statusOf } from '../../domain/status.js';
import type { GameInformation } from '../../journal/index.js';
import { activeAbilityBindings, activeGrantedAbilities } from '../../plugin/ability-presence.js';
import type { GrantedAbility } from '../../plugin/granted-ability.js';
import type { StatusChangedEvent } from '../../plugin/hooks.js';
import type { PluginContext } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { InternalContextOptions } from './types.js';

export interface NotificationRuntimeDeps {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player, options?: InternalContextOptions) => PluginContext;
  readonly buildGrantedContext: (grant: GrantedAbility, options?: InternalContextOptions) => PluginContext;
}

export interface NotificationRuntime {
  notifyStatus(event: StatusChangedEvent, options?: InternalContextOptions): Promise<void>;
  scopedStatus(options?: InternalContextOptions): ((event: StatusChangedEvent) => Promise<void>) | undefined;
  allowsInformation(seat: number, message: GameInformation): boolean;
}

export function createNotificationRuntime(deps: NotificationRuntimeDeps): NotificationRuntime {
  const { state, registry, buildContext, buildGrantedContext } = deps;

  const contextBuilders = (options?: InternalContextOptions) => ({
    buildContext: (player: Player) => buildContext(player, options),
    buildGrantedContext: (grant: GrantedAbility) => buildGrantedContext(grant, options),
  });

  const notifyStatus = async (event: StatusChangedEvent, options?: InternalContextOptions) => {
    for (const entry of activeAbilityBindings(state, registry, contextBuilders(options), { includePlayer: () => true })) {
      const hook = entry.plugin.hooks.onStatusChanged;
      if (!hook) continue;
      const target = findPlayer(state, event.player.seat)!;
      await hook(entry.buildContext(), Object.freeze({
        ...event,
        player: Object.freeze({ seat: target.seat, alive: target.alive }),
        after: Object.freeze(statusOf(target)),
      }));
    }
  };
  const scopedStatus = (options?: InternalContextOptions) => options?.setupDependencies?.size
    ? (event: StatusChangedEvent) => notifyStatus(event, options) : undefined;

  function allowsInformation(seat: number, message: GameInformation): boolean {
    const player = findPlayer(state, seat);
    if (!player) return false;
    if (registry.get(player.role)?.informationReception?.(buildContext(player), message) === false) return false;
    return activeGrantedAbilities(state, registry, { seat }).every(grant => grant.mode !== 'actual'
      || registry.get(grant.role)?.informationReception?.(buildGrantedContext(grant), message) !== false);
  }

  return { notifyStatus, scopedStatus, allowsInformation };
}
