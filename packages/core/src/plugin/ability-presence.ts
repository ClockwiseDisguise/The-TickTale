import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import { abilityIdentityFor } from '../status/effect-runtime.js';
import { STORYTELLER_SEAT, type GrantedAbility } from './granted-ability.js';
import type { CharacterRegistry } from './plugin-registry.js';

type Retention = NonNullable<GameState['retainedAbilities']>[number];
function matchingRetention(state: GameState, registry: CharacterRegistry, player: Player, record: Retention): boolean {
  const team = registry.get(player.role)?.team;
  if (record.target !== player.seat || !team || !record.teams.includes(team)) return false;
  const source = state.players.find(value => value.seat === record.source);
  return !!source && (source.alive || record.persistAfterSourceDeath === true)
    && source.role === record.sourceRole && abilityIdentityFor(source).instanceId === record.sourceInstance;
}

/** Keep future slots queued while a provider is temporarily impaired. */
export function hasRetainedAbilityLink(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return !!state.retainedAbilities?.some(record => matchingRetention(state, registry, player, record));
}

/** Retained capability is effective only while its provider is healthy. */
export function hasRetainedAbility(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return !!state.retainedAbilities?.some(record => {
    if (!matchingRetention(state, registry, player, record)) return false;
    const source = state.players.find(value => value.seat === record.source)!;
    if (!source.alive && record.persistAfterSourceDeath) return true;
    const status = statusOf(source);
    return !status.drunk && !status.poisoned;
  });
}
export function abilityPresent(state: GameState, registry: CharacterRegistry, player: Player, trail: ReadonlySet<string> = new Set()): boolean {
  return !isAbilitySilenced(state, registry, player.seat, player.role, trail)
    && (player.alive || registry.get(player.role)?.actsWhileDead === true || hasRetainedAbility(state, registry, player));
}

/** Silence is separate from drunkenness and poisoning and creates no malady status. */
export function isAbilitySilenced(state: GameState, registry: CharacterRegistry, seat: number, role: string, trail: ReadonlySet<string> = new Set()): boolean {
  const key = `silence:${seat}:${role}`;
  if (trail.has(key)) return true;
  const next = new Set([...trail, key]);
  return (state.silencedAbilities ?? []).some(record => {
    const team = registry.get(role)?.team;
    if (record.targetSeat !== seat || !team || record.teams && !record.teams.includes(team)) return false;
    const grant = state.grantedAbilities?.find(value => value.id === record.sourceInstance || value.id === record.sourceRootInstance);
    if (grant) return grantedAbilityPresent(state, registry, grant, next) && !isGrantedAbilityImpaired(state, grant);
    const source = state.players.find(player => player.seat === record.sourceSeat);
    if (!source?.alive || abilityIdentityFor(source).instanceId !== (record.sourceRootInstance ?? record.sourceInstance)) return false;
    const status = statusOf(source);
    return !status.drunk && !status.poisoned && !isAbilitySilenced(state, registry, source.seat, source.role, next);
  });
}

function granterLinkValid(state: GameState, registry: CharacterRegistry, grant: GrantedAbility, trail: ReadonlySet<string> = new Set()): boolean {
  if (!grant.granter) return true;
  const parent = state.grantedAbilities?.find(item => item.id === grant.granter!.instanceId);
  if (parent) {
    if (parent.seat !== grant.granter.seat || parent.role !== grant.granter.role) return false;
    const carrier = state.players.find(player => player.seat === parent.seat);
    if (grant.persistAfterGranterDeath && carrier && !carrier.alive) return granterLinkValid(state, registry, parent, trail);
    return grantedAbilityPresent(state, registry, parent, trail);
  }
  const source = state.players.find(player => player.seat === grant.granter!.seat);
  if (!source) return false;
  if (grant.persistAfterGranterDeath && !source.alive) {
    // Once persisted after death, the granted ability stays active even though the granter died.
    return source.role === grant.granter.role && abilityIdentityFor(source).instanceId === grant.granter.instanceId;
  }
  return abilityPresent(state, registry, source, trail)
    && source.role === grant.granter.role
    && abilityIdentityFor(source).instanceId === grant.granter.instanceId;
}

/** Whether a granted ability instance is currently active and eligible to run. */
export function grantedAbilityPresent(state: GameState, registry: CharacterRegistry, grant: GrantedAbility, trail: ReadonlySet<string> = new Set()): boolean {
  if (!state.grantedAbilities?.some(item => item.id === grant.id) || trail.has(grant.id)) return false;
  const next = new Set([...trail, grant.id]);
  const plugin = registry.get(grant.role);
  if (!plugin) return false;
  if (isAbilitySilenced(state, registry, grant.seat, grant.role, next)) return false;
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
        if (!plugin || !granterLinkValid(state, registry, grant) || isAbilitySilenced(state, registry, grant.seat, grant.role)) return false;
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
