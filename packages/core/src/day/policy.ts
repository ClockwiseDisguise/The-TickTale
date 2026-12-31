import type { GameState } from '../domain/game-state.js';
import { findPlayer } from '../domain/game-state.js';
import { isAliveForRules } from '../domain/player.js';
import type { ContextFactory } from '../engine/context.js';
import { journalEntriesFor } from '../journal/index.js';
import { abilityPresent, activeGrantedAbilities } from '../plugin/ability-presence.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { CharacterDayAbilities } from './ability-types.js';
import { lastPublicLife } from './public-life.js';

export type VoteVisibility = 'public' | 'blind';

export interface DayPolicy {
  readonly allowWhileDead?: boolean;
  readonly maxNominationsPerDay?: number;
  /** Per-seat lifetime cap. A plugin with an instance-scoped limit can instead return a daily cap of zero when spent. */
  readonly maxNominationsPerGame?: number;
  readonly maxVotesPerNomination?: number;
  readonly consumeDeadVote?: boolean;
}

export type ResolvedDayPolicy = Required<Omit<DayPolicy, 'maxNominationsPerGame'>> & Pick<DayPolicy, 'maxNominationsPerGame'>;
export interface DayPolicies {
  storytellerNominations?(): boolean;
  canCloseNominations?(): boolean;
  voteThreshold?(): number | undefined;
  readonly storytellerExecution?: CharacterDayAbilities['storytellerExecution'];
  voteVisibility?(): VoteVisibility;
  public(seat: number): ResolvedDayPolicy;
  actual(seat: number): ResolvedDayPolicy;
}

export const DEFAULT_DAY_POLICY: ResolvedDayPolicy = Object.freeze({
  allowWhileDead: false, maxNominationsPerDay: 1, maxVotesPerNomination: 1, consumeDeadVote: true,
});

function combine(policies: readonly DayPolicy[]): ResolvedDayPolicy {
  if (!policies.length) return DEFAULT_DAY_POLICY;
  function limits(key: 'maxNominationsPerDay' | 'maxNominationsPerGame' | 'maxVotesPerNomination') {
    const values = policies.flatMap(p => p[key] === undefined ? [] : [p[key]]);
    if (values.some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('Invalid day policy limit: ' + key);
    return values;
  }
  const daily = limits('maxNominationsPerDay');
  const votes = limits('maxVotesPerNomination');
  const game = limits('maxNominationsPerGame');
  return {
    allowWhileDead: policies.some(p => p.allowWhileDead),
    consumeDeadVote: !policies.some(p => p.consumeDeadVote === false),
    maxNominationsPerDay: daily.includes(0) ? 0 : Math.max(1, ...daily),
    maxVotesPerNomination: votes.includes(0) ? 0 : Math.max(1, ...votes),
    ...(game.length ? {maxNominationsPerGame: Math.min(...game)} : {}),
  };
}

/** Compute entry permissions from the caller's already-authorized journal stream. */
export function projectPublicDayPolicy(registry: CharacterRegistry, view: {
  readonly availableVotes?: number;
  readonly seat: number; readonly day: number; readonly entries: readonly import('../journal/index.js').JournalEntry[];
  readonly scriptRoles: readonly string[];
}): ResolvedDayPolicy {
  const projected = combine(registry.all().flatMap(plugin => plugin.dayAbilities?.publicPolicy?.(view) ?? []));
  return view.availableVotes === 0 ? { ...projected, maxVotesPerNomination: 0 } : projected;
}

export function createDayPolicies(state: GameState, registry: CharacterRegistry, contexts: Pick<ContextFactory, 'buildContext' | 'buildGrantedContext'>,
  scriptRoles?: readonly string[], delivered?: DayPolicies['public']): DayPolicies {
  function tablePolicies<T>(rule: 'storytellerNominations' | 'canCloseNominations' | 'voteThreshold',
    select: (value: number | boolean | undefined) => T | undefined) {
    for (const player of state.players) {
      const check = registry.get(player.role)?.dayAbilities?.[rule];
      if (!check || !abilityPresent(state, registry, player)) continue;
      const result = select(check(contexts.buildContext(player)));
      if (result !== undefined) return result;
    }
  }
  return {
    storytellerNominations: () => tablePolicies('storytellerNominations', value => value === true ? true : undefined) ?? false,
    canCloseNominations: () => tablePolicies('canCloseNominations', value => value === false ? false : undefined) ?? true,
    voteThreshold: () => tablePolicies('voteThreshold', value => typeof value === 'number' ? value : undefined),
    storytellerExecution: scriptRoles?.map(id => registry.get(id)?.dayAbilities?.storytellerExecution).find(Boolean),
    voteVisibility() {
      for (const owner of state.players) {
        const rule = registry.get(owner.role)?.hooks.passive?.voteVisibility;
        if (rule && abilityPresent(state, registry, owner) && rule(contexts.buildContext(owner)) === 'blind') return 'blind';
      }
      if (contexts.buildGrantedContext) {
        for (const grant of activeGrantedAbilities(state, registry)) {
          const rule = registry.get(grant.role)?.hooks.passive?.voteVisibility;
          if (rule && grant.mode === 'actual' && rule(contexts.buildGrantedContext(grant)) === 'blind') return 'blind';
        }
      }
      return 'public';
    },
    public(seat) {
      const player = findPlayer(state, seat);
      const base = delivered?.(seat) ?? (!registry.all().some(plugin => plugin.dayAbilities?.publicPolicy)
        ? DEFAULT_DAY_POLICY : projectPublicDayPolicy(registry, {seat, day: state.dayNumber,
        entries: journalEntriesFor({...state.journal, revealed: false}, {kind: 'player', seat}, { privateSince: state.seatEntrySeq?.[seat] }),
        scriptRoles: scriptRoles ?? registry.all().map(plugin => plugin.id)}));
      if (!player) return base;
      const visible: DayPolicy[] = [base];
      if (player.votes === 0 && registry.get(player.role)?.team === 'traveler' && lastPublicLife(state, seat) !== false)
        visible.push({ maxVotesPerNomination: 0 });
      for (const owner of state.players) {
        const plugin = registry.get(owner.role);
        const rule = plugin?.hooks.passive?.dayPolicy;
        if (plugin?.team !== 'traveler' || !rule || !abilityPresent(state, registry, owner)) continue;
        const policy = rule(contexts.buildContext(owner), { seat, alive: lastPublicLife(state, seat) ?? true });
        if (policy) visible.push(policy);
      }
      return visible.length === 1 ? base : combine(visible);
    },
    actual(seat) {
      const target = findPlayer(state, seat);
      if (!target) return DEFAULT_DAY_POLICY;
      const ref = {seat, alive: target.alive};
      const policies: DayPolicy[] = [];
      for (const owner of state.players) {
        const read = registry.get(owner.role)?.hooks.passive?.dayPolicy;
        if (!read || !abilityPresent(state, registry, owner)) continue;
        const policy = read(contexts.buildContext(owner), registry.get(owner.role)?.team === 'traveler'
          ? { seat, alive: isAliveForRules(target) } : ref);
        if (policy) policies.push(policy);
      }
      if (contexts.buildGrantedContext) {
        for (const grant of activeGrantedAbilities(state, registry)) {
          const read = registry.get(grant.role)?.hooks.passive?.dayPolicy;
          if (!read || grant.mode !== 'actual') continue;
          const policy = read(contexts.buildGrantedContext(grant), ref);
          if (policy) policies.push(policy);
        }
      }
      return combine(policies);
    },
  };
}
