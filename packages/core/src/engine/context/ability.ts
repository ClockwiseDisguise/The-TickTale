import { findPlayer, type GameState } from '../../domain/game-state.js';
import { publiclyAliveSeats } from '../../day/public-life.js';
import { isAliveForRules, type Player } from '../../domain/player.js';
import type { RoleId } from '../../domain/role.js';
import { statusOf } from '../../domain/status.js';
import type { AbilityLineageEntry } from '../../interactions/types.js';
import type { NightControl } from '../../night/night-control.js';
import {
  abilityPresent,
  abilitySilencingSources,
  activeGrantedAbilities,
  grantedAbilityPresent,
  hasRetainedAbility,
  isAbilitySilenced,
  isGrantedAbilityImpaired,
  retentionSources,
} from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT, type AbilityGranter, type GrantedAbility } from '../../plugin/granted-ability.js';
import type { PluginAbility, PluginContext, SelfPlayerRef } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import { demonPlayers } from '../../rules/demon-presence.js';
import { abilityIdentityFor, type EffectRuntime } from '../../status/effect-runtime.js';
import type { AbilityIdentity, AbilityInstanceId } from '../../status/status-effects.js';
import type { ContextFactoryDeps } from '../context.js';
import type { RoleLifecycle } from './role-lifecycle.js';
import {
  EngineContextError, NO_NIGHT, type ContextBuilders, type ContextRuntime, type InternalContextOptions,
} from './runtime.js';

export interface SimulationBinding {
  readonly statePath: readonly string[];
  readonly parent: AbilityIdentity;
  readonly rootInstance: AbilityInstanceId;
  readonly lineage: readonly AbilityLineageEntry[];
}

interface AbilitySite {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly effects: Pick<EffectRuntime, 'get'>;
  readonly pluginStateFor: ContextRuntime['pluginStateFor'];
  readonly seat: number;
  readonly role: RoleId;
  readonly night: NightControl;
  readonly options: InternalContextOptions;
  readonly binding?: SimulationBinding;
  readonly granted?: GrantedAbility;
}

function lineageForGrant(state: GameState, target: GrantedAbility): readonly AbilityLineageEntry[] {
  const chain: AbilityLineageEntry[] = [];
  const seen = new Set<string>();
  let cursor: GrantedAbility | undefined = target;
  while (cursor?.granter && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const granter: AbilityGranter = cursor.granter;
    const parent = state.grantedAbilities?.find(item => item.id === granter.instanceId);
    if (!parent) {
      chain.unshift(Object.freeze({ role: granter.role, mode: 'actual' as const }));
      break;
    }
    chain.unshift(Object.freeze({ role: parent.role, mode: parent.mode }));
    cursor = parent;
  }
  return chain;
}

/** Bind the original incarnation once. Activity and impairment remain live throughout resolution. */
export function bindAbility(site: AbilitySite) {
  const { state, registry, effects, pluginStateFor, seat, role, night, options, binding, granted } = site;
  const isStoryteller = seat === STORYTELLER_SEAT;
  const current = isStoryteller ? undefined : findPlayer(state, seat);
  if (!isStoryteller && !current) throw new EngineContextError(`no player occupies seat ${seat}`);
  const plugin = registry.get(role);
  if (!plugin) throw new EngineContextError(`role ${role} of seat ${seat} is not registered`);
  const pluginState = pluginStateFor(seat);

  const statePath = binding?.statePath ?? granted?.statePath ?? [];
  const identity: AbilityIdentity = binding ? Object.freeze({
    instanceId: `${binding.parent.instanceId}:simulated:${role}:${JSON.stringify(statePath)}` as AbilityInstanceId,
    seat, role,
  }) : granted ? Object.freeze({
    instanceId: granted.id, seat: granted.seat, role: granted.role,
  }) : abilityIdentityFor(current!, role);
  const rootInstance = binding?.rootInstance ?? identity.instanceId;
  // A secret wake keeps the original private memory. Passive listeners still see the inactive ability.
  const secretWake = !!((night !== NO_NIGHT || options.simulateSecret) && !granted
    && current?.registeredAlive && !abilityPresent(state, registry, current));
  const mode = secretWake || binding ? 'simulated' : granted?.mode ?? 'actual';
  const ancestors = binding?.lineage ?? (granted ? lineageForGrant(state, granted) : []);
  const abilityLineage = Object.freeze([...ancestors, Object.freeze({ role, mode })]);
  const interruption = { value: false };
  const ability: PluginAbility = Object.freeze({
    rootInstanceId: rootInstance,
    get impairments() {
      const seats = granted?.impairmentMode === 'none' ? []
        : granted?.impairmentMode === 'granter' ? [granted.granter?.seat]
          : granted?.impairmentMode === 'both' ? [seat, granted.granter?.seat] : [seat];
      return Object.freeze(state.players.filter(player => seats.includes(player.seat)).flatMap(player => player.status.effects)
        .filter(effect => effect.state === 'active' && (!effect.abilityScope || effect.abilityScope === rootInstance))
        .map(effect => effects.get(effect.id)!));
    },
    get disabledBy() { return Object.freeze(abilitySilencingSources(state, registry, seat, role)); },
    get retentionSources() {
      return Object.freeze(current && !current.alive ? retentionSources(state, registry, current) : []);
    },
    get retained() { return !!current && !current.alive && hasRetainedAbility(state, registry, current); },
    get nightWakeSuppressed() { return state.phase === 'night' && state.nightWakeSuppressions?.[seat] === state.dayNumber + 1; },
    instanceId: identity.instanceId,
    role,
    mode,
    get active() {
      if (granted) {
        return !!state.grantedAbilities?.some(item => item.id === granted.id)
          && grantedAbilityPresent(state, registry, granted);
      }
      return !!current && abilityIdentityFor(current).instanceId === rootInstance
        && (secretWake ? !isAbilitySilenced(state, registry, seat, role) : abilityPresent(state, registry, current));
    },
    get impaired() {
      if (interruption.value) return true;
      if (mode === 'simulated') return true;
      if (granted) return isGrantedAbilityImpaired(state, granted);
      if (!current) return false;
      const st = statusOf(current);
      return st.drunk || st.poisoned;
    },
  });
  return {
    current, plugin, isStoryteller, pluginState, statePath, identity, rootInstance, secretWake,
    abilityLineage, interruption, ability,
    mask: granted?.maskedBy ? registry.get(granted.maskedBy)?.maskGrants : undefined,
    storytellerPolicy: isStoryteller && granted?.sourceRole ? registry.get(granted.sourceRole)?.storytellerGrants : undefined,
  };
}

export type BoundAbility = ReturnType<typeof bindAbility>;

interface PlayerViewSite {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly bound: Pick<BoundAbility, 'current' | 'plugin' | 'identity' | 'secretWake'>;
  readonly granted?: GrantedAbility;
  readonly lastKnownIdentity: RoleLifecycle['lastKnownIdentity'];
  readonly getContext: () => PluginContext;
}

export function buildPlayerViews(site: PlayerViewSite) {
  const { state, registry, bound, granted, lastKnownIdentity, getContext } = site;
  const { current, plugin, secretWake, identity: { seat, role } } = bound;

  function snapshot(present: Player): SelfPlayerRef {
    const actual = registry.get(present.role);
    if (!actual) throw new EngineContextError(`role ${present.role} of seat ${present.seat} is not registered`);
    return Object.freeze({
      seat: present.seat, alive: present.alive || !!(secretWake && present === current), role: present.role,
      ...(secretWake && present === current ? { actualAlive: present.alive } : {}),
      team: actual.team, alignment: present.alignment, status: Object.freeze(statusOf(present)),
    });
  }
  const storytellerSelf = (): SelfPlayerRef => Object.freeze({
    seat: STORYTELLER_SEAT,
    alive: true,
    actualAlive: true,
    role,
    team: plugin.team,
    alignment: plugin.team === 'minion' || plugin.team === 'demon' ? 'evil' : 'good',
    status: Object.freeze({ drunk: false, poisoned: false, alive: true }),
  });
  const self = current ? snapshot(current) : storytellerSelf();
  const presentationRole = granted?.maskedBy ?? (granted?.hiddenFromOwner ? lastKnownIdentity(seat)?.role ?? current?.role ?? role : role);
  const extraChoice = !granted?.maskedBy && granted?.hiddenFromOwner && plugin.team === 'minion' && current && registry.get(current.role)?.team === 'demon'
    ? { grantedByOther: true as const } : {};

  function readSelf(): SelfPlayerRef {
    if (!current) return storytellerSelf();
    const value = snapshot(current);
    // A retained dead player acts normally. The table and all life counts stay truthful.
    return !current.alive && hasRetainedAbility(state, registry, current, 'untilDusk')
      ? Object.freeze({ ...value, alive: true, actualAlive: false }) : value;
  }

  function players(): PluginContext['players'] {
    return Object.freeze(state.players.map(player => {
      const by = player.registeredAliveBy;
      const alive = isAliveForRules(player) && (!by || (
        (!by.townsfolkOnly || registry.get(player.role)?.team === 'townsfolk')
        && getContext().abilityIsEffective({ seat: by.seat, alive: true }, by.role, by.instance)
      ));
      return Object.freeze({ ...snapshot(player), actualAlive: player.alive, alive });
    }));
  }

  function publiclyAlive(): readonly number[] {
    return Object.freeze([...publiclyAliveSeats(state)]);
  }

  const knownIdentityFor: PluginContext['knownIdentityFor'] = target => {
    const known = lastKnownIdentity(target.seat);
    return known ? Object.freeze({ ...known }) : undefined;
  };
  const demons = () => Object.freeze(demonPlayers(state, registry).map(snapshot));
  const demonHolder = () => {
    const player = state.demonHolderSeat === undefined ? undefined : findPlayer(state, state.demonHolderSeat);
    return player ? Object.freeze({ seat: player.seat, alive: player.alive }) : undefined;
  };

  // Decisions use the initial actor snapshot. Public getters read fresh state on every access.
  return {
    self, snapshot, presentationRole, extraChoice, readSelf, players, publiclyAlive,
    knownIdentityFor, demons, demonHolder,
  };
}

export type PlayerViews = ReturnType<typeof buildPlayerViews>;

interface AbilityQueryServices extends Pick<ContextFactoryDeps, 'state' | 'registry' | 'pluginStates'> {
  readonly defaults: ContextBuilders;
  readonly deps: Pick<ContextFactoryDeps, 'activeNightControl'>;
  readonly buildContextFor: (
    seat: number, role: RoleId, night: NightControl, options: InternalContextOptions,
    binding?: SimulationBinding, granted?: GrantedAbility,
  ) => PluginContext;
}

export function createAbilityQueries(services: AbilityQueryServices) {
  const { state, registry, pluginStates, defaults, deps, buildContextFor } = services;
  const { buildContext, buildGrantedContext } = defaults;

  function provides(role: RoleId, requested: RoleId, owner: () => PluginContext): boolean {
    const declaration = registry.get(role)?.providedAbilities;
    if (!declaration) return false;
    const { character, state, players, self, ability } = owner();
    return declaration(Object.freeze({ character, state, players, self, ability })).includes(requested);
  }

  const abilityInstanceIdFor: PluginContext['abilityInstanceIdFor'] = target => {
    const player = findPlayer(state, target.seat);
    if (!player) throw new EngineContextError('Unknown ability owner');
    return abilityIdentityFor(player).instanceId;
  };

  const abilitySpent: PluginContext['abilitySpent'] = target => {
    const player = findPlayer(state, target.seat);
    if (!player) return false;
    const uses = Object.values(pluginStates.get(target.seat)?.usesRemaining ?? {});
    return (uses.length > 0 && uses.every(value => value <= 0))
      || registry.get(player.role)?.hooks.passive?.abilitySpent?.(buildContext(player)) === true;
  };

  const abilityIsEffective: PluginContext['abilityIsEffective'] = (target, role, rootId) => {
    const player = findPlayer(state, target.seat);
    if (player && (!rootId || abilityIdentityFor(player).instanceId === rootId) && abilityPresent(state, registry, player)) {
      const owner = buildContext(player);
      if (!owner.ability.impaired && (player.role === role || provides(player.role, role, () => owner))) return true;
    }
    return activeGrantedAbilities(state, registry, { seat: target.seat }).some(grant => {
      if (grant.mode !== 'actual' || rootId && grant.id !== rootId || isGrantedAbilityImpaired(state, grant)) return false;
      return grant.role === role || provides(grant.role, role, () => buildGrantedContext(grant));
    });
  };

  const abilityProviders: PluginContext['abilityProviders'] = role => Object.freeze(state.players.filter(player => {
    if (player.role === role) return true;
    if (provides(player.role, role, () => buildContext(player))) return true;
    return activeGrantedAbilities(state, registry, { seat: player.seat }).some(grant => grant.mode === 'actual'
      && (grant.role === role || provides(grant.role, role, () => buildGrantedContext(grant))));
  }).map(player => buildContext(player).self));

  function triggerFor(
    ability: PluginAbility, night: NightControl, reactionOptions: InternalContextOptions,
  ): PluginContext['triggerAbility'] {
    return async (target, requested, event, rootId) => {
      if (ability.mode !== 'actual' || !ability.active) return;
      const player = findPlayer(state, target.seat);
      const grants = activeGrantedAbilities(state, registry, { seat: target.seat });
      const deliver = async (recipient: PluginContext) => {
        const provider = recipient.ability.role;
        const hook = registry.get(provider)?.hooks.onAbilityTriggered;
        if (hook && (provider === requested || provides(provider, requested, () => recipient))) {
          await hook(recipient, { ...event, role: requested });
        }
      };
      const controlFor = (provider: RoleId, grant?: GrantedAbility) => deps.activeNightControl?.(target.seat, provider, grant) ?? night;
      if (player && (!rootId || abilityIdentityFor(player).instanceId === rootId) && abilityPresent(state, registry, player)) {
        await deliver(buildContextFor(player.seat, player.role, controlFor(player.role), reactionOptions));
      }
      for (const grant of grants) {
        if (grant.mode !== 'actual' || rootId && grant.id !== rootId || !grantedAbilityPresent(state, registry, grant)) continue;
        await deliver(buildContextFor(grant.seat, grant.role, controlFor(grant.role, grant), reactionOptions, undefined, grant));
      }
    };
  }

  return { abilityInstanceIdFor, abilitySpent, abilityIsEffective, abilityProviders, triggerFor };
}
