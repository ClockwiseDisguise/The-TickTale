import {prepareGameEvents, type JournalInput} from '../journal/index.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import { statusOf } from '../domain/status.js';
import type { PlayerStatus } from '../domain/status.js';
import { assertPluginState } from '../plugin/contract.js';
import type { StatusChangedEvent } from '../plugin/hooks.js';
import type { PluginState } from '../plugin/plugin-state.js';
import type { AbilityIdentity, AbilityInstanceId, EffectDraft, EffectId, EffectIntent, EffectTag, PluginUpdateDraft, StatusEffect, SuspensionReason } from './status-effects.js';

export class EffectUpdateError extends Error {
  constructor(message: string) { super(message); this.name = 'EffectUpdateError'; }
}

/** Call after every real role change, including transitions back to a prior role. */
export function advanceAbilityInstance(player: Player): void {
  player.status.ability = { role: player.role, incarnation: (player.status.ability?.incarnation ?? 0) + 1 };
}

export function abilityIdentityFor(player: Player, role: RoleId = player.role): AbilityIdentity {
  if (!player.status.ability || player.status.ability.role !== player.role) advanceAbilityInstance(player);
  return Object.freeze({
    instanceId: `ability:${player.seat}:${role}:${player.status.ability!.incarnation}` as AbilityInstanceId,
    seat: player.seat, role,
  });
}

export function frozenEffect(effect: StatusEffect): StatusEffect {
  return Object.freeze({ ...effect, tags: Object.freeze([...effect.tags]), source: Object.freeze({ ...effect.source }), suspensions: Object.freeze(effect.suspensions.map(reason => Object.freeze({ ...reason }))) });
}

function sameStatus(first: PlayerStatus, second: PlayerStatus): boolean {
  return first.alive === second.alive && first.drunk === second.drunk && first.poisoned === second.poisoned;
}

export interface EffectRuntime {
  /** Finish effects and release external suspensions attributed to this source tree. */
  release(source: AbilityIdentity, notifyWithinScope?: (event: StatusChangedEvent) => Promise<void>): Promise<void>;
  /** Applies the same synchronous release transaction to an isolated preview, without dispatch. */
  projectRelease(source: AbilityIdentity): void;
  readonly revision: number;
  get(id: EffectId): StatusEffect | undefined;
  update<S extends PluginState>(source: AbilityIdentity, state: S, edit: (draft: PluginUpdateDraft<S>) => void, notifyWithinScope?: (event: StatusChangedEvent) => Promise<void>): Promise<void>;
}

/** Transactions commit synchronously; reactions are queued and drain after that commit. */
export function createEffectRuntime(
  game: GameState,
  notify: (event: StatusChangedEvent) => Promise<void>,
  getActionId?: () => string | undefined,
  protection: {
    readonly immune: (intent: EffectIntent) => boolean;
    readonly beforeStatus?: (intent: EffectIntent) => Promise<boolean>;
    readonly tagsFor: (source: AbilityIdentity) => readonly EffectTag[];
    readonly scopeFor?: (source: AbilityIdentity, target: number) => AbilityInstanceId | undefined;
    readonly silenced?: (source: AbilityIdentity) => boolean;
  } = { immune: () => false, tagsFor: () => [] },
): EffectRuntime {
  let sequence = Math.max(0, ...game.players.flatMap(player => (player.status.effects).map(effect => Number(effect.id.split(':').at(-1)) || 0)));
  let draining = false;
  let revision = 0;
  let editing = false;
  const pending = new Map<number, { before: PlayerStatus; changed: Set<EffectId> }>();

  function intentFor(effect: StatusEffect): EffectIntent {
    const target = findPlayer(game, effect.target)!;
    return Object.freeze({
      target: Object.freeze({ seat: target.seat, alive: target.alive }),
      ...(effect.suspensions.length ? { suspensions: effect.suspensions } : {}),
      kind: effect.kind,
      source: Object.freeze({ ...effect.source }),
      tags: Object.freeze([...effect.tags]),
    });
  }

  function immune(effect: StatusEffect): boolean {
    return protection.immune(intentFor(effect));
  }

  function records(): Map<EffectId, StatusEffect> {
    return new Map(game.players.flatMap(player => player.status.effects.map(effect => [
      effect.id,
      // Saved games predating provenance tags still carry the original role.
      effect.tags === undefined ? frozenEffect({ ...effect, tags: protection.tagsFor(effect.source) }) : effect,
    ] as const)));
  }

  function snapshot(): ReadonlyMap<number, PlayerStatus> {
    return new Map(game.players.map(player => [player.seat, statusOf(player)]));
  }

  function enqueue(before: ReadonlyMap<number, PlayerStatus>, changed: ReadonlyMap<number, Set<EffectId>> = new Map()): void {
    for (const player of game.players) {
      const prior = before.get(player.seat)!;
      const ids = changed.get(player.seat) ?? new Set<EffectId>();
      if (sameStatus(prior, statusOf(player)) && ids.size === 0) continue;
      const previous = pending.get(player.seat);
      if (previous) for (const id of ids) previous.changed.add(id);
      else pending.set(player.seat, { before: prior, changed: new Set(ids) });
    }
  }

  async function drain(deliver: typeof notify): Promise<void> {
    // A reaction may await its own update: that update commits now and the outer
    // drain delivers its notifications after the current observer finishes.
    if (draining) return;
    draining = true;
    let delivered = 0;
    try {
      while (pending.size) {
        if (++delivered > 128) throw new EffectUpdateError('status reaction cycle limit exceeded');
        const seat = [...pending.keys()].sort((a, b) => a - b)[0]!;
        const entry = pending.get(seat)!;
        pending.delete(seat);
        const player = findPlayer(game, seat)!;
        await deliver({
          player: Object.freeze({ seat, alive: player.alive }),
          before: Object.freeze({ ...entry.before }),
          after: Object.freeze(statusOf(player)),
          changedEffects: Object.freeze([...entry.changed]),
        });
      }
    } catch (error) {
      pending.clear();
      throw error;
    } finally { draining = false; }
  }

  function prepare<S extends PluginState>(source: AbilityIdentity, state: S, edit: (draft: PluginUpdateDraft<S>) => void) {
    if (editing) throw new EffectUpdateError('nested edit callbacks are not supported');
    const before = snapshot();
    const original = records();
    const draftRecords = new Map(original);
    const prevented = new Set<EffectId>();
    const draftState = structuredClone(state);
    let draftSequence = sequence;
    let open = true;
    const requireOpen = () => { if (!open) throw new EffectUpdateError('effect draft is closed'); };
    function reasonFor(input: SuspensionReason) {
      if (!input.reason?.trim()) throw new EffectUpdateError('suspension reason must not be empty');
      return { by: input.by ?? source.instanceId, reason: input.reason };
    }
    function change(id: EffectId, apply: (effect: StatusEffect) => StatusEffect): void {
      requireOpen();
      const effect = draftRecords.get(id);
      if (!effect) throw new EffectUpdateError(`unknown effect ${id}`);
      if (effect.state !== 'ended') draftRecords.set(id, apply(effect));
    }
    const effects: EffectDraft = {
      get(id) { requireOpen(); const effect = draftRecords.get(id); return effect ? frozenEffect(effect) : undefined; },
      create(input) {
        requireOpen();
        const target = typeof input.target === 'number' ? input.target : input.target.seat;
        if (!findPlayer(game, target)) throw new EffectUpdateError(`no player occupies seat ${target}`);
        if (input.kind !== 'drunk' && input.kind !== 'poisoned') throw new EffectUpdateError('invalid status effect kind');
        if (input.key !== undefined && !input.key.trim()) throw new EffectUpdateError('effect key must not be empty');
        const id = `effect:${++draftSequence}` as EffectId;
        const abilityScope = protection.scopeFor?.(source, target);
        let effect = frozenEffect({ id, target, kind: input.kind, state: 'active', suspensions: [], source: { ...source, ...(input.key === undefined ? {} : { key: input.key }) }, tags: protection.tagsFor(source), ...(abilityScope ? { abilityScope } : {}) });
        if (immune(effect)) {
          prevented.add(id);
          effect = frozenEffect({ ...effect, state: 'ended' });
        }
        draftRecords.set(id, effect);
        return id;
      },
      suspend(id, input) {
        const reason = reasonFor(input);
        change(id, effect => effect.suspensions.some(item => item.by === reason.by && item.reason === reason.reason) ? effect : frozenEffect({ ...effect, state: 'suspended', suspensions: [...effect.suspensions, reason] }));
      },
      resume(id, input) {
        const reason = reasonFor(input);
        change(id, effect => {
          const suspensions = effect.suspensions.filter(item => item.by !== reason.by || item.reason !== reason.reason);
          if (suspensions.length === effect.suspensions.length) return effect;
          return frozenEffect({ ...effect, state: suspensions.length ? 'suspended' : immune(effect) ? 'ended' : 'active', suspensions });
        });
      },
      end(id) { change(id, effect => frozenEffect({ ...effect, state: 'ended' })); },
      purify(target, kind) {
        requireOpen();
        const seat = typeof target === 'number' ? target : target.seat;
        if (!findPlayer(game, seat)) throw new EffectUpdateError(`no player occupies seat ${seat}`);
        if (kind !== undefined && kind !== 'drunk' && kind !== 'poisoned') throw new EffectUpdateError('invalid status effect kind');
        for (const effect of draftRecords.values()) {
          if (effect.target === seat && (kind === undefined || effect.kind === kind)) effects.end(effect.id);
        }
      },
    };
    editing = true;
    try {
      const result: unknown = edit({ state: draftState, effects });
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        // Discard async work without leaving an unhandled rejection behind.
        void Promise.resolve(result).catch(() => {});
        throw new EffectUpdateError('update callback must be synchronous');
      }
      assertPluginState(draftState);
    } finally { editing = false; open = false; }

    // Preserve the established memory container, without reusing a draft that
    // plugin code can retain. Stage the transaction for pure predicates: wards read the new
    // private memory and status, with no observer seeing an intermediate state.
    const priorState = structuredClone(state);
    const priorEffects = game.players.map(player => player.status.effects);
    const committedState = structuredClone(draftState);
    const replaceState = (next: PluginState) => {
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, next);
    };
    const stageEffects = () => {
      for (const player of game.players) {
        player.status.effects = [...draftRecords.values()].filter(effect => effect.target === player.seat);
      }
    };
    replaceState(committedState);
    stageEffects();
    editing = true;
    try {
      for (const effect of draftRecords.values()) {
        if (effect.state === 'ended') continue;
        const reason = 'ability-silenced';
        const suspended = effect.suspensions.some(item => item.by === effect.source.instanceId && item.reason === reason);
        const disabled = protection.silenced?.(effect.source) === true;
        if (disabled === suspended) continue;
        const suspensions = disabled ? [...effect.suspensions, { by: effect.source.instanceId, reason }]
          : effect.suspensions.filter(item => item.by !== effect.source.instanceId || item.reason !== reason);
        draftRecords.set(effect.id, frozenEffect({ ...effect, state: suspensions.length ? 'suspended' : 'active', suspensions }));
      }
      stageEffects();
      // Ending is terminal. Each pass removes effects, so restored protectors
      // can protect other wards without suspension/immunity oscillation.
      for (;;) {
        const blocked = [...draftRecords.values()].filter(effect => effect.state !== 'ended' && immune(effect));
        if (!blocked.length) break;
        for (const effect of blocked) {
          if (!original.has(effect.id)) prevented.add(effect.id);
          draftRecords.set(effect.id, frozenEffect({ ...effect, state: 'ended' }));
        }
        stageEffects();
      }
    } catch (error) {
      replaceState(priorState);
      game.players.forEach((player, index) => { player.status.effects = priorEffects[index]!; });
      throw error;
    } finally { editing = false; }

    // Restore authority before validating: failed journal batches must leave no staged state.
    replaceState(priorState);
    game.players.forEach((player, index) => { player.status.effects = priorEffects[index]!; });

    const expectedRevision = revision;
    return {
      // A suspended effect becomes a real threat only when its last suspension ends.
      activations: [...draftRecords.values()].filter(e => e.state === 'active' && original.get(e.id)?.state !== 'active'),
      block(effect: StatusEffect) {
        prevented.add(effect.id);
        draftRecords.set(effect.id, frozenEffect({ ...effect, state: 'ended' }));
      },
      apply,
    };

    function apply() {
      if (revision !== expectedRevision) throw new EffectUpdateError('status changed during pre-commit ruling');
      const changed = new Map<number, Set<EffectId>>();
      for (const [id, effect] of draftRecords) {
        const prior = original.get(id);
        if (prior && prior.state === effect.state && prior.suspensions.length === effect.suspensions.length &&
          prior.suspensions.every(reason => effect.suspensions.some(item => item.by === reason.by && item.reason === reason.reason))) {
          draftRecords.set(id, prior);
          continue;
        }
        const ids = changed.get(effect.target) ?? new Set<EffectId>();
        ids.add(id); changed.set(effect.target, ids);
      }
      // Build every fact against draft authority and validate the whole batch first.
      const actionId = getActionId?.();
      const metadata = {audience: {kind: 'truth'} as const, ...(actionId ? {actionId} : {})};
      const facts: JournalInput[] = [];
      for (const [seat, ids] of changed) {
        for (const id of ids) {
          const effect = draftRecords.get(id)!;
          facts.push({...metadata, event: {
            type: 'effect.changed', effectId: id, targetSeat: seat,
            kind: effect.kind, state: effect.state,
            ...(prevented.has(id) ? { prevented: true as const } : {}),
            sourceSeat: effect.source.seat === 0 ? null : effect.source.seat, role: effect.source.role,
            ...(effect.source.originActionId ? {originActionId: effect.source.originActionId} : {}),
            ...(effect.source.key ? {key: effect.source.key} : {}),
          }});
        }
        const player = findPlayer(game, seat)!;
        const prior = before.get(seat)!;
        const after = statusOf({...player, status: {
          ...player.status,
          effects: [...draftRecords.values()].filter(effect => effect.target === seat),
        }});
        if (prior.drunk !== after.drunk || prior.poisoned !== after.poisoned) {
          facts.push({...metadata, event: {
            type: 'status.changed', seat,
            before: {drunk: prior.drunk, poisoned: prior.poisoned},
            after: {drunk: after.drunk, poisoned: after.poisoned},
          }});
        }
      }
      const prepared = prepareGameEvents(game, facts);
      // Commit state and all prepared facts synchronously, before notifying observers.
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, committedState);
      for (const player of game.players) {
        player.status.effects = [...draftRecords.values()].filter(effect => effect.target === player.seat);
      }
      sequence = draftSequence;
      revision++;
      game.journal.entries.push(...prepared);
      enqueue(before, changed);
    }
  }

  async function commit(transaction: ReturnType<typeof prepare>) {
    if (protection.beforeStatus) {
      for (const effect of transaction.activations) {
        if (await protection.beforeStatus(intentFor(effect))) transaction.block(effect);
      }
    }
    transaction.apply();
  }

  function prepareRelease(source: AbilityIdentity) {
    const belongs = (id: string) => id === source.instanceId || id.startsWith(source.instanceId + ':');
    const affected = game.players.flatMap(p => p.status.effects).filter(effect => effect.state !== 'ended' &&
      (belongs(effect.source.instanceId) || effect.suspensions.some(s => belongs(s.by))));
    if (!affected.length) return;
    return prepare(source,{},draft => {
      for (const effect of affected) {
        if (belongs(effect.source.instanceId)) draft.effects.end(effect.id);
        else for (const reason of effect.suspensions) if (belongs(reason.by)) draft.effects.resume(effect.id,reason);
      }
    });
  }

  return {
    get revision() { return revision; },
    get(id) { const effect = records().get(id); return effect ? frozenEffect(effect) : undefined; },
    async update(source,state,edit,notifyWithinScope = notify) {
      await commit(prepare(source,state,edit));
      await drain(notifyWithinScope);
    },
    async release(source,notifyWithinScope = notify) {
      const transaction = prepareRelease(source);
      if (transaction) {
        await commit(transaction);
        await drain(notifyWithinScope);
      }
    },
    projectRelease(source) { prepareRelease(source)?.apply(); },
  };
}
