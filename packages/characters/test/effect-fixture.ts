import { createContextFactory, createDeathResolver } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { informationEqual } from '../src/validation/fake-info.js';
import type { ContextFactory, EffectId, PlayerRef, RegisteredIdentity, RegistrationContext, StorytellerQuestion } from '@ticktale/core';

/** Isolated calculation fixtures expose their one scripted identity through the new pure-plan contract. */
export function fixtureRegistration(identity: (target: PlayerRef) => Promise<RegisteredIdentity>): Pick<RegistrationContext, 'identity' | 'prepare' | 'commit'> {
  return { identity, async prepare(reads) {
    const unique = [...new Map(reads.map(read => [`${read.player.seat}:${read.reading}:${read.purpose ?? ''}`, read])).values()];
    return { id: 'fixture-plan', revision: 1, authorityRevision: 'fixture', queries: await Promise.all(unique.map(async (read, index) => {
      const actual = await identity(read.player); const id = `fixture-query:${index}`;
      return { id, targetSeat: read.player.seat, reading: read.reading, ...(read.purpose ? { purpose: read.purpose } : {}), actual, candidates: [actual],
        scope: { actionId: 'fixture-action', queryId: id, authorityRevision: 'fixture', askerSeat: null, targetSeat: read.player.seat, reading: read.reading } };
    })) };
  }, async commit() {} };
}

export function fixtureInformationPlanAnswer(question: StorytellerQuestion, desired?: unknown): unknown | undefined {
  if (question.type !== 'freeform' || question.form?.type !== 'informationPlan') return undefined;
  const plan = question.form.plan;
  const normalized = Array.isArray(desired) && desired.length === 1 && typeof desired[0] === 'number'
    ? { type: 'balloonistPlayer', player: { seat: desired[0] } } : desired;
  const option = normalized === undefined ? plan.options.find(option => option.id === plan.defaultOptionId) ?? plan.options[0]!
    : plan.options.find(option => informationEqual(option.message, normalized));
  if (!option) return desired;
  return { planId: plan.id, revision: plan.revision, optionId: option.id };
}
import { createEffectRuntime, abilityIdentityFor, statusOf, type GameState, type Player, type PluginState, type RoleId, type AbilityInstanceId, type DeepReadonly, type PluginAbility, type PluginPlayer } from '@ticktale/core';

export function createSeatHelpers(state: GameState, factory: ContextFactory, effectSource: number) {
  const player = (seat: number) => state.players.find(value => value.seat === seat)!;
  const ctx = (seat = 1) => factory.buildContext(player(seat));
  const afflict = async (seat = 1, kind: 'drunk' | 'poisoned' = 'poisoned') => {
    let id!: EffectId;
    await ctx(effectSource).update(draft => { id = draft.effects.create({ target: seat, kind }); });
    return () => ctx(effectSource).update(draft => draft.effects.end(id));
  };
  return { player, ctx, afflict };
}

/** Real effect bookkeeping for isolated hook tests; notification behavior is covered through context factories. */
export function effectFixture(seats: readonly {
  seat: number;
  alive: boolean;
}[], self: {
  seat: number;
  role: RoleId;
  alignment: 'good' | 'evil';
}, memory: PluginState) {
  const players: Player[] = seats.map(player => ({
    ...player, role: player.seat === self.seat ? self.role : 'fixture', alignment: player.seat === self.seat ? self.alignment : 'good', votes: 99999, status: {
      effects: []
    }
  }));
  const state: GameState = {
    gameId: 'hook-effects' as GameState['gameId'], players, setup: {
      spectatorVisibility: 'public'
    }, phase: 'night', dayNumber: 0, status: 'running', verdict: null, dayState: {
      nominations: [], pendingExecution: null, executedToday: false, dayEnded: false
    }, journal: {
      entries: [], revealed: false
    }
  };
  const runtime = createEffectRuntime(state, async () => {
  });
  const identity = abilityIdentityFor(players.find(player => player.seat === self.seat)!, self.role);
  return {
    players, runtime, ability: {
      instanceId: identity.instanceId, role: identity.role, mode: 'actual', active: true
    } satisfies PluginAbility, effects: {
      get: runtime.get
    }, update: (edit: Parameters<typeof runtime.update>[2]) => runtime.update(identity, memory, edit), status: (seat: number) => statusOf(players.find(player => player.seat === seat)!)
  };
}
/** Match the production detached, recursively frozen plugin-memory contract. */
export function memorySnapshot<T>(memory: T): DeepReadonly<T> {
  const visited = new WeakSet<object>();
  const freeze = (value: unknown): void => {
    if (value && typeof value === 'object' && !visited.has(value)) {
      visited.add(value);
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
  };
  const snapshot = structuredClone(memory);
  freeze(snapshot);
  return snapshot as DeepReadonly<T>;
}
export function memoryUpdate(memory: PluginState) {
  return effectFixture([{
      seat: 1, alive: true
    }], {
    seat: 1, role: 'fixture', alignment: 'good'
  }, memory).update;
}
export function fixtureAbility(role: RoleId, mode: PluginAbility['mode'] = 'actual'): PluginAbility {
  return {
    instanceId: 'fixture-ability' as AbilityInstanceId, role, mode, active: true
  };
}
export function fixturePlayer(spec: Pick<PluginPlayer, 'seat'> & Partial<PluginPlayer>): PluginPlayer {
  const alive = spec.alive ?? true;
  const team = spec.team ?? 'townsfolk';
  return memorySnapshot({
    seat: spec.seat, alive, role: spec.role ?? 'fixture', team,
    alignment: spec.alignment ?? (team === 'minion' || team === 'demon' ? 'evil' : 'good'),
    status: {
      drunk: false, poisoned: false, ...spec.status, alive
    },
  });
}
/** Configure the recorded actor and executing ability together, including simulated ownership. */
export interface FixtureJournalOptions {
  readonly seat: number;
  readonly role: RoleId;
  readonly mode: PluginAbility['mode'];
  readonly sourceRole?: RoleId;
  readonly alignment?: Player['alignment'];
  readonly alive?: boolean;
}
export function fixtureJournal(options: FixtureJournalOptions) {
  const { seat, role, mode, sourceRole = role, alignment = 'good', alive = true } = options;
  const player: Player = {
    seat, role: sourceRole, alignment, alive, votes: 99999, status: {
      effects: []
    }
  };
  const state: GameState = {
    gameId: 'fixture-journal' as GameState['gameId'], players: Array.from({
      length: Math.max(10, seat)
    }, (_, i) => ({
      ...player, seat: i + 1
    })), setup: {
      spectatorVisibility: 'public'
    }, phase: 'night', dayNumber: 0, status: 'running', verdict: null, dayState: {
      nominations: [], pendingExecution: null, executedToday: false, dayEnded: false
    }, journal: {
      entries: [], revealed: false
    }
  };
  const registry = createCharacterRegistry([...new Set([sourceRole, role])].map(id => ({
    id, team: 'townsfolk' as const, hooks: {},
  })));
  let factory: ReturnType<typeof createContextFactory>;
  const death = createDeathResolver(state, {
    registry, buildContext: p => factory.buildContext(p)
  });
  factory = createContextFactory({
    state, registry, pluginStates: new Map([[seat, {}]]), deathResolver: death, gateway: createStubDecisionGateway([], { autoConfirm: true }), random: {
      next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items
    }
  });
  const actual = factory.buildContext(player);
  const ctx = mode === 'simulated' ? actual.simulate(role, ['simulated']) : actual;
  return {
    storyteller: { async decide(question: StorytellerQuestion) {
      const answer = fixtureInformationPlanAnswer(question);
      return answer === undefined ? ctx.storyteller.decide(question) : question.type === 'freeform' ? question.schema.parse(answer) : answer;
    } }, interactions: ctx.interactions, preview: ctx.preview, ability: ctx.ability, action: ctx.action, attack: ctx.attack, inform: ctx.inform, informPlayer: ctx.informPlayer, journal: state.journal
  };
}
