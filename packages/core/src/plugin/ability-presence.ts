import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import { statusOf } from '../domain/status.js';
import { abilityIdentityFor } from '../status/effect-runtime.js';
import type { CharacterPlugin } from './character-plugin.js';
import { STORYTELLER_SEAT, type GrantedAbility } from './granted-ability.js';
import type { PluginContext } from './plugin-context.js';
import type { CharacterRegistry } from './plugin-registry.js';

/** A dead provider may itself be retained. Trace each path to a live or independently persistent source. */
function hasRetention(state: GameState, registry: CharacterRegistry, player: Player,
  mode: 'link' | 'active' | 'untilDusk', sources?: Set<number>, trail: readonly number[] = []): boolean {
  if (!state.retainedAbilities?.length || trail.includes(player.seat)) return false;
  const team = registry.get(player.role)?.team;
  if (!team) return false;
  let found = false;
  for (const record of state.retainedAbilities) {
    if (record.target !== player.seat || !record.teams.includes(team) || (mode === 'untilDusk' && !record.untilDusk)) continue;
    const source = state.players.find(value => value.seat === record.source);
    if (!source || source.role !== record.sourceRole || abilityIdentityFor(source).instanceId !== record.sourceInstance) continue;
    if (source.alive || !record.persistAfterSourceDeath) {
      if (mode !== 'link' && !record.untilDusk) {
        const status = statusOf(source);
        if (status.drunk || status.poisoned) continue;
      }
      if (!source.alive && !hasRetention(state, registry, source, mode === 'link' ? 'link' : 'active',
        sources, [...trail, player.seat])) continue;
    }
    if (!sources) return true;
    sources.add(source.seat);
    found = true;
  }
  return found;
}

/** Include upstream providers even while impaired so their recovery can resume suspended effects. */
export function retentionSources(state: GameState, registry: CharacterRegistry, player: Player): readonly number[] {
  const sources = new Set<number>();
  hasRetention(state, registry, player, 'link', sources);
  return [...sources];
}

/** Keep future slots queued while a provider is temporarily impaired. */
export function hasRetainedAbilityLink(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return hasRetention(state, registry, player, 'link');
}

export function hasRetainedAbility(state: GameState, registry: CharacterRegistry, player: Player, mode: 'active' | 'untilDusk' = 'active'): boolean {
  return hasRetention(state, registry, player, mode);
}

export function abilityPresent(state: GameState, registry: CharacterRegistry, player: Player, trail: ReadonlySet<string> = new Set()): boolean {
  return !isAbilitySilenced(state, registry, player.seat, player.role, trail)
    && (player.alive || registry.get(player.role)?.actsWhileDead === true || hasRetainedAbility(state, registry, player));
}

/** A secret death preserves the normal wake, but never grants a real ability. */
export function canWakeAtNight(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return player.registeredAlive ? !isAbilitySilenced(state, registry, player.seat, player.role)
    : abilityPresent(state, registry, player);
}

/** Silence is separate from drunkenness and poisoning and creates no malady status. */
export function isAbilitySilenced(state: GameState, registry: CharacterRegistry, seat: number, role: string, trail: ReadonlySet<string> = new Set()): boolean {
  const key = `silence:${seat}:${role}`;
  if (trail.has(key)) return true;
  return abilitySilencingSources(state, registry, seat, role, trail).length > 0;
}

/** Effective provenance for independently persistent rules; never a malady. */
export function abilitySilencingSources(state: GameState, registry: CharacterRegistry, seat: number, role: string, trail: ReadonlySet<string> = new Set()) {
  const key = `silence:${seat}:${role}`;
  if (trail.has(key)) return [];
  const next = new Set([...trail, key]);
  return (state.silencedAbilities ?? []).filter(record => {
    const team = registry.get(role)?.team;
    if (record.targetSeat !== seat || !team || record.teams && !record.teams.includes(team)) return false;
    if (record.permanent) return true;
    const grant = state.grantedAbilities?.find(value => value.id === record.sourceInstance || value.id === record.sourceRootInstance);
    if (grant) return grantedAbilityPresent(state, registry, grant, next) && !isGrantedAbilityImpaired(state, grant);
    const source = state.players.find(player => player.seat === record.sourceSeat);
    if (!source?.alive || abilityIdentityFor(source).instanceId !== (record.sourceRootInstance ?? record.sourceInstance)) return false;
    if (record.untilDeparture) return true;
    const status = statusOf(source);
    return !status.drunk && !status.poisoned && !isAbilitySilenced(state, registry, source.seat, source.role, next);
  }).map(record => ({ seat: record.sourceSeat, role: record.sourceRole
    ?? state.grantedAbilities?.find(grant => grant.id === record.sourceInstance || grant.id === record.sourceRootInstance)?.role
    ?? state.players.find(player => player.seat === record.sourceSeat)?.role ?? role,
  instanceId: record.sourceInstance as import('../status/status-effects.js').AbilityInstanceId }));
}

function granterLinkValid(state: GameState, registry: CharacterRegistry, grant: GrantedAbility, trail: ReadonlySet<string> = new Set(), allowDeadSelfGranter = false): boolean {
  if (!grant.granter) return true;
  const parent = state.grantedAbilities?.find(item => item.id === grant.granter!.instanceId);
  if (parent) {
    if (parent.seat !== grant.granter.seat || parent.role !== grant.granter.role) return false;
    const carrier = state.players.find(player => player.seat === parent.seat);
    if ((grant.persistAfterGranterDeath || (allowDeadSelfGranter && parent.seat === grant.seat)) && carrier && !carrier.alive) {
      return granterLinkValid(state, registry, parent, trail, allowDeadSelfGranter);
    }
    return grantedAbilityPresent(state, registry, parent, trail);
  }
  const source = state.players.find(player => player.seat === grant.granter!.seat);
  if (!source) return false;
  if ((grant.persistAfterGranterDeath || (allowDeadSelfGranter && source.seat === grant.seat)) && !source.alive) {
    // Once persisted after death (or during the owner/granter's own death triggers),
    // the granted ability stays linked even though the granter is dead.
    return source.role === grant.granter.role && abilityIdentityFor(source).instanceId === grant.granter.instanceId;
  }
  return abilityPresent(state, registry, source, trail)
    && source.role === grant.granter.role
    && abilityIdentityFor(source).instanceId === grant.granter.instanceId;
}

/** Whether a granted ability instance is currently active and eligible to run. */
export function grantedAbilityPresent(state: GameState, registry: CharacterRegistry, grant: GrantedAbility, trail: ReadonlySet<string> = new Set(), ignoreSilence = false): boolean {
  if (!state.grantedAbilities?.some(item => item.id === grant.id) || trail.has(grant.id)) return false;
  const next = new Set([...trail, grant.id]);
  const plugin = registry.get(grant.role);
  if (!plugin) return false;
  if (!ignoreSilence && isAbilitySilenced(state, registry, grant.seat, grant.role, next)) return false;
  if (!granterLinkValid(state, registry, grant, next)) return false;
  if (grant.seat === STORYTELLER_SEAT) return true;
  const owner = state.players.find(player => player.seat === grant.seat);
  if (!owner) return false;
  return owner.alive
    || grant.persistAfterOwnerDeath === true
    || plugin.actsWhileDead === true
    || hasRetainedAbility(state, registry, owner);
}

/** Whether a granted ability instance is impaired under its impairment policy. */
export function isGrantedAbilityImpaired(state: GameState, grant: GrantedAbility, trail: ReadonlySet<string> = new Set()): boolean {
  if (trail.has(grant.id)) return true;
  const next = new Set([...trail, grant.id]);
  if (grant.mode === 'simulated') return true;
  if (grant.impairmentMode === 'none') return false;
  const owner = grant.seat === STORYTELLER_SEAT ? undefined : state.players.find(player => player.seat === grant.seat);
  const ownerStatus = owner ? statusOf(owner) : undefined;
  const ownerImpaired = !!(ownerStatus?.drunk || ownerStatus?.poisoned);
  const scopedImpaired = owner?.status.effects.some(effect => effect.abilityScope === grant.id && effect.state === 'active') === true;

  let granterImpaired = false;
  if (grant.granter) {
    const parent = state.grantedAbilities?.find(item => item.id === grant.granter!.instanceId);
    const granter = state.players.find(player => player.seat === grant.granter!.seat);
    if (parent && (!granter || granter.alive || !grant.persistAfterGranterDeath)) {
      granterImpaired = isGrantedAbilityImpaired(state, parent, next);
    } else if (granter && (granter.alive || !grant.persistAfterGranterDeath)) {
      const granterStatus = statusOf(granter);
      granterImpaired = !!(granterStatus.drunk || granterStatus.poisoned);
    }
  }

  switch (grant.impairmentMode) {
    case 'owner':
      return ownerImpaired || scopedImpaired;
    case 'granter':
      return granterImpaired || scopedImpaired;
    case 'both':
      return ownerImpaired || granterImpaired || scopedImpaired;
  }
}

/** Returns all active granted abilities in deterministic seat-then-insertion order (storyteller seat 0 last). */
export function activeGrantedAbilities(
  state: GameState,
  registry: CharacterRegistry,
  filter?: { readonly seat?: number; readonly allowDead?: boolean },
): readonly GrantedAbility[] {
  const list = state.grantedAbilities;
  if (!list?.length) return [];
  return list
    .filter(grant => {
      if (filter?.seat !== undefined && grant.seat !== filter.seat) return false;
      if (filter?.allowDead) {
        const plugin = registry.get(grant.role);
        if (!plugin || !granterLinkValid(state, registry, grant, new Set(), true) || isAbilitySilenced(state, registry, grant.seat, grant.role)) return false;
        return grant.seat === STORYTELLER_SEAT || state.players.some(p => p.seat === grant.seat);
      }
      return grantedAbilityPresent(state, registry, grant);
    })
    .sort((a, b) => {
      const aOrder = a.seat === STORYTELLER_SEAT ? Number.MAX_SAFE_INTEGER : a.seat;
      const bOrder = b.seat === STORYTELLER_SEAT ? Number.MAX_SAFE_INTEGER : b.seat;
      return aOrder - bOrder;
    });
}

export interface AbilityContextBuilders<C = PluginContext | Promise<PluginContext>> {
  readonly buildContext: (player: Player) => C;
  readonly buildGrantedContext?: (grant: GrantedAbility) => C;
}

export interface AbilityBinding<C = PluginContext | Promise<PluginContext>> {
  readonly seat: number;
  readonly role: RoleId;
  readonly alive: boolean;
  readonly plugin: CharacterPlugin;
  readonly player?: Player;
  readonly grant?: GrantedAbility;
  readonly buildContext: () => C;
}

export interface ActiveAbilityFilter {
  readonly seat?: number;
  readonly excludeSeat?: number;
  readonly allowDead?: boolean;
  readonly includePlayer?: (player: Player) => boolean;
  readonly includeGrant?: (grant: GrantedAbility) => boolean;
}

/**
 * Returns a unified list of active ability bindings (intrinsic player abilities first,
 * followed by active granted abilities in deterministic seat-then-insertion order).
 */
export function activeAbilityBindings<C = PluginContext | Promise<PluginContext>>(
  state: GameState,
  registry: CharacterRegistry,
  builders: AbilityContextBuilders<C>,
  filter?: ActiveAbilityFilter,
): readonly AbilityBinding<C>[] {
  const result: AbilityBinding<C>[] = [];
  for (const player of state.players) {
    if (filter?.seat !== undefined && player.seat !== filter.seat) continue;
    if (filter?.excludeSeat !== undefined && player.seat === filter.excludeSeat) continue;
    const plugin = registry.get(player.role);
    if (!plugin) continue;
    const eligible = filter?.includePlayer
      ? filter.includePlayer(player)
      : filter?.allowDead
        ? !isAbilitySilenced(state, registry, player.seat, player.role)
        : abilityPresent(state, registry, player);
    if (!eligible) continue;
    result.push({
      seat: player.seat,
      role: player.role,
      alive: player.alive,
      plugin,
      player,
      buildContext: () => builders.buildContext(player),
    });
  }
  if (builders.buildGrantedContext) {
    const buildGranted = builders.buildGrantedContext;
    for (const grant of activeGrantedAbilities(state, registry, {
      ...(filter?.seat !== undefined ? { seat: filter.seat } : {}),
      ...(filter?.allowDead ? { allowDead: true } : {}),
    })) {
      if (filter?.excludeSeat !== undefined && grant.seat === filter.excludeSeat) continue;
      if (filter?.includeGrant && !filter.includeGrant(grant)) continue;
      const plugin = registry.get(grant.role);
      if (!plugin) continue;
      const alive = grant.seat === STORYTELLER_SEAT
        ? true
        : (state.players.find(p => p.seat === grant.seat)?.alive ?? false);
      result.push({
        seat: grant.seat,
        role: grant.role,
        alive,
        plugin,
        grant,
        buildContext: () => buildGranted(grant),
      });
    }
  }
  return result;
}
