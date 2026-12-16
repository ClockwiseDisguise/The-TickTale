import { runNight } from '../src/night/night-pipeline.js';
import { describe, expect, it } from 'vitest';
import { createContextFactory } from '../src/engine/context.js';
import { statusOf } from '../src/domain/status.js';
import { impair } from './effect-fixture.js';
import type { EffectId } from '../src/status/status-effects.js';
import type { CharacterHooks } from '../src/plugin/hooks.js';
import type { PluginState } from '../src/plugin/plugin-state.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import { advanceAbilityInstance } from '../src/status/effect-runtime.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

function harness(hooks: CharacterHooks = {}, otherHooks: CharacterHooks = {}, gateway = createStubDecisionGateway()) {
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const pluginStates = new Map<number, PluginState>([[1, {}], [2, {}]]);
  const registry = makeRegistry([{ id: 'source', team: 'demon', hooks }, { id: 'target', team: 'townsfolk', hooks: otherHooks }]);
  const factory = createContextFactory({
    state, pluginStates,
    registry,
    gateway,
    random: { next: () => 0, int: () => 0, pick: items => items[0]!, shuffle: items => items },
    deathResolver: { submit: async () => ({ actuallyDied: [], preventedBy: [], chainTriggered: [] }) },
  });
  return { state, factory, registry, pluginStates, ctx: factory.buildContext(state.players[0]!) };
}

describe('trusted status effects', () => {
  it('restores trusted provenance for persisted effects predating effect tags', async () => {
    const { ctx, state, factory } = harness({}, { passive: { effectImmunity(context, intent) {
      return context.state.protected === true && intent.tags.includes('demon-ability');
    } } });
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    const persisted = JSON.parse(JSON.stringify(state.players[1]!.status.effects[0]));
    delete persisted.tags;
    state.players[1]!.status.effects = [persisted];
    expect(ctx.effects.get(id)?.tags).toEqual(['demon-ability']);
    await factory.buildContext(state.players[1]!).update(draft => { draft.state.protected = true; });
    expect(ctx.effects.get(id)?.state).toBe('ended');
    expect(statusOf(state.players[1]!).poisoned).toBe(false);
    expect(state.journal.entries.filter(entry => entry.event.type === 'effect.changed')
      .map(({ event }) => 'prevented' in event && event.prevented)).toEqual([false, false]);
  });

  it('blocks harmful effects synchronously with immutable trusted source provenance', async () => {
    const { ctx, state } = harness({}, { passive: { effectImmunity(context, intent) {
      expect(context.self.status.poisoned).toBe(false);
      expect(Object.isFrozen(intent)).toBe(true);
      expect(Object.isFrozen(intent.tags)).toBe(true);
      expect(Object.isFrozen(intent.source)).toBe(true);
      expect(intent.source).toMatchObject({ seat: 1, role: 'source', instanceId: ctx.ability.instanceId });
      return intent.target.seat === 2 && intent.tags.includes('demon-ability');
    } } });
    let id!: EffectId;
    await ctx.update(draft => {
      id = draft.effects.create({ target: 2, kind: 'drunk' });
      expect(draft.effects.get(id)?.state).toBe('ended');
    });
    expect(ctx.effects.get(id)?.state).toBe('ended');
    expect(statusOf(state.players[1]!).drunk).toBe(false);
    expect(state.journal.entries.find(entry => entry.event.type === 'effect.changed')?.event)
      .toMatchObject({ state: 'ended', prevented: true });
    await ctx.update(draft => draft.effects.resume(id, { reason: 'anything' }));
    expect(ctx.effects.get(id)?.state).toBe('ended');
  });

  it('retains original demon provenance after role change when a suspension resumes', async () => {
    const { ctx, state, factory } = harness({}, { passive: { effectImmunity(context, intent) {
      return context.state.protected === true && intent.tags.includes('demon-ability');
    } } });
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    await ctx.update(draft => draft.effects.suspend(id, { reason: 'source-impaired' }));
    state.players[0]!.role = 'target';
    await factory.buildContext(state.players[1]!).update(draft => { draft.state.protected = true; });
    await factory.buildContext(state.players[0]!).update(draft => draft.effects.resume(id, { by: ctx.ability.instanceId, reason: 'source-impaired' }));
    expect(ctx.effects.get(id)?.state).toBe('ended');
    expect(statusOf(state.players[1]!).poisoned).toBe(false);
  });

  it('rolls back private memory and staged effects if protection evaluation fails', async () => {
    const { ctx, state } = harness({ passive: { effectImmunity(context) {
      if (context.state.fail) throw new Error('invalid protection');
      return false;
    } } });
    await expect(ctx.update(draft => {
      draft.state.fail = true;
      draft.effects.create({ target: 2, kind: 'poisoned' });
    })).rejects.toThrow('invalid protection');
    expect(ctx.state).toEqual({});
    expect(state.players[1]!.status.effects).toEqual([]);
    expect(statusOf(state.players[1]!).poisoned).toBe(false);
  });

  it('preserves IDs through independent suspension reasons and terminal end', async () => {
    const { ctx, state } = harness();
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'poisoned', key: 'poison' }); });
    expect(ctx.effects.get(id)).toMatchObject({ id, state: 'active', kind: 'poisoned', source: { instanceId: ctx.ability.instanceId, key: 'poison' } });
    await ctx.update(draft => { draft.effects.suspend(id, { reason: 'drunk' }); draft.effects.suspend(id, { reason: 'other' }); });
    expect(statusOf(state.players[1]!).poisoned).toBe(false);
    await ctx.update(draft => { draft.effects.resume(id, { reason: 'drunk' }); });
    expect(ctx.effects.get(id)?.state).toBe('suspended');
    await ctx.update(draft => { draft.effects.resume(id, { reason: 'other' }); });
    expect(ctx.effects.get(id)?.state).toBe('active');
    await ctx.update(draft => { draft.effects.end(id); draft.effects.resume(id, { reason: 'other' }); });
    expect(ctx.effects.get(id)?.state).toBe('ended');
    expect(statusOf(state.players[1]!).poisoned).toBe(false);
  });

  it('commits state and effects before notifications, including overlapping provenance', async () => {
    const seen: unknown[] = [];
    const { ctx, state } = harness({ onStatusChanged(context, event) { seen.push({ memory: context.state.ready, event }); } });
    let first!: EffectId;
    let second!: EffectId;
    await ctx.update(draft => { draft.state.ready = true; first = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    await ctx.update(draft => { second = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    await ctx.update(draft => { draft.effects.end(first); });
    expect(statusOf(state.players[1]!).poisoned).toBe(true);
    expect(seen).toHaveLength(3);
    expect(seen[0]).toMatchObject({ memory: true, event: { player: { seat: 2 }, changedEffects: [first], after: { poisoned: true } } });
    expect(seen[1]).toMatchObject({ event: { changedEffects: [second], before: { poisoned: true }, after: { poisoned: true } } });
    expect(seen[2]).toMatchObject({ event: { changedEffects: [first], after: { poisoned: true } } });
  });

  it('rolls back invalid edits and asynchronous callbacks without notifying', async () => {
    let notifications = 0;
    const { ctx } = harness({ onStatusChanged() { notifications++; } });
    await expect(ctx.update(draft => { draft.state.invalid = true; draft.effects.create({ target: 99, kind: 'poisoned' }); })).rejects.toThrow();
    expect(ctx.state.invalid).toBeUndefined();
    await expect(ctx.update(async draft => { draft.state.invalid = true; draft.effects.create({ target: 2, kind: 'drunk' }); })).rejects.toThrow(/synchronous/);
    expect(ctx.state.invalid).toBeUndefined();
    expect(notifications).toBe(0);
  });

  it('retains nested reaction edits and processes them deterministically', async () => {
    const order: string[] = [];
    const { ctx } = harness({ async onStatusChanged(context, event) {
      order.push(`source:${event.player.seat}`);
      if (event.player.seat === 2 && !context.state.reacted) await context.update(draft => { draft.state.reacted = true; draft.effects.create({ target: 1, kind: 'drunk' }); });
    } }, { onStatusChanged(_context, event) { order.push(`target:${event.player.seat}`); } });
    await ctx.update(draft => { draft.state.ready = true; draft.effects.create({ target: 2, kind: 'poisoned' }); });
    expect(ctx.state).toMatchObject({ ready: true, reacted: true });
    expect(ctx.self.status.drunk).toBe(true);
    expect(order).toEqual(['source:2', 'target:2', 'source:1', 'target:1']);
  });

  it('bounds status reaction cycles', async () => {
    const { ctx } = harness({ async onStatusChanged(context) { await context.update(draft => { draft.effects.create({ target: 2, kind: 'poisoned' }); }); } });
    await expect(ctx.update(draft => { draft.effects.create({ target: 2, kind: 'poisoned' }); })).rejects.toThrow(/cycle|limit/);
  });

  it('provides immutable live truth while preserving source identity', async () => {
    const { ctx, state, factory } = harness();
    const snapshot = ctx.players;
    const sourceId = ctx.ability.instanceId;
    state.players[0]!.alive = false;
    state.players[1]!.role = 'source';
    expect(ctx.self.alive).toBe(false);
    expect(snapshot[0]!.alive).toBe(true);
    expect(ctx.players[1]!.role).toBe('source');
    expect(Object.isFrozen(ctx.self)).toBe(true);
    expect(Object.isFrozen(ctx.self.status)).toBe(true);
    expect(factory.buildContext(state.players[0]!).ability.instanceId).toBe(sourceId);
    expect(factory.buildContext(state.players[0]!).simulate('target', ['simulation']).ability.mode).toBe('simulated');
  });

  it('separates the same suspension reason from different ability instances', async () => {
    const { ctx, factory, state } = harness();
    const other = factory.buildContext(state.players[1]!);
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'drunk' }); });
    await ctx.update(draft => { draft.effects.suspend(id, { reason: 'disabled' }); });
    await other.update(draft => { draft.effects.suspend(id, { reason: 'disabled' }); });
    await ctx.update(draft => { draft.effects.resume(id, { reason: 'disabled' }); });
    expect(ctx.effects.get(id)?.suspensions).toEqual([{ by: other.ability.instanceId, reason: 'disabled' }]);
    expect(ctx.effects.get(id)?.state).toBe('suspended');
  });

  it('keeps old effect and source identity across role incarnations', async () => {
    const { ctx, state, factory } = harness();
    let first!: EffectId;
    await ctx.update(draft => { first = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    const original = ctx.ability.instanceId;
    state.players[0]!.role = 'target';
    advanceAbilityInstance(state.players[0]!);
    state.players[0]!.role = 'source';
    advanceAbilityInstance(state.players[0]!);
    const fresh = factory.buildContext(state.players[0]!);
    expect(fresh.ability.instanceId).not.toBe(original);
    expect(ctx.effects.get(first)?.source.instanceId).toBe(original);
    await ctx.update(draft => { draft.effects.end(first); });
    expect(fresh.effects.get(first)?.state).toBe('ended');
  });

  it('preserves live getters in night contexts and separates true owner from simulated role', async () => {
    const { state, factory } = harness();
    const night = factory.buildNightContext({ owner: state.players[0]!, role: 'source', nightNumber: 2,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
    }).simulate('target', ['simulation']);
    expect(night.self.role).toBe('source');
    expect(night.ability).toMatchObject({ role: 'target', mode: 'simulated' });
    await night.update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); });
    expect(night.self.status.poisoned).toBe(true);
  });

  it('projects full truth candidates before exposing a player decision or choice result', async () => {
    const gateway = createDecisionGateway();
    const { ctx } = harness({}, {}, gateway);
    const choice = ctx.choose.player({ prompt: 'pick', candidates: ctx.players });
    const decision = gateway.pending()[0]!;
    expect(decision.question).toMatchObject({ candidates: [{ seat: 1, alive: true }, { seat: 2, alive: true }] });
    expect((decision.question as { candidates: unknown }).candidates).toEqual([{ seat: 1, alive: true }, { seat: 2, alive: true }]);
    gateway.answer(decision.id, [2]);
    await expect(choice).resolves.toEqual({ seat: 2, alive: true });
  });

  it('rolls back effects when private state validation fails and closes retained drafts', async () => {
    const { ctx, state } = harness();
    await expect(ctx.update(draft => {
      draft.state.usesRemaining = { shot: -1 };
      draft.effects.create({ target: 2, kind: 'drunk' });
    })).rejects.toThrow();
    expect(ctx.state).toEqual({});
    expect(statusOf(state.players[1]!).drunk).toBe(false);
    let retained: Parameters<Parameters<typeof ctx.update>[0]>[0] | undefined;
    await ctx.update(draft => { retained = draft; draft.state.done = true; });
    retained!.state.done = false;
    expect(ctx.state.done).toBe(true);
    expect(() => retained!.effects.create({ target: 2, kind: 'drunk' })).toThrow(/closed/);
  });

  it('does not notify for idempotent operations or a transaction with no final effect change', async () => {
    let calls = 0;
    const { ctx } = harness({ onStatusChanged() { calls++; } });
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    calls = 0;
    await ctx.update(draft => {
      draft.effects.suspend(id, { reason: 'temporary' });
      draft.effects.resume(id, { reason: 'temporary' });
      draft.effects.resume(id, { reason: 'absent' });
    });
    expect(calls).toBe(0);
  });

  it('invalidates cached registration after effect or private-state updates within the same context', async () => {
    let calls = 0;
    const { ctx, factory, state } = harness({}, { onIdentityRegistration(context, event) {
      calls++;
      return { ...event.truth, role: context.self.status.poisoned || context.state.forceSource ? 'source' : 'target' };
    } });
    const target = factory.buildContext(state.players[1]!);
    await expect(ctx.registration.identity(target.self, 'role')).resolves.toMatchObject({ role: 'target' });
    await ctx.registration.identity(target.self, 'role');
    expect(calls).toBe(1);
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    await expect(ctx.registration.identity(target.self, 'role')).resolves.toMatchObject({ role: 'source' });
    await ctx.update(draft => { draft.effects.end(id); });
    await expect(ctx.registration.identity(target.self, 'role')).resolves.toMatchObject({ role: 'target' });
    await target.update(draft => { draft.state.forceSource = true; });
    await expect(ctx.registration.identity(target.self, 'role')).resolves.toMatchObject({ role: 'source' });
    expect(calls).toBe(4);
  });

  it('purifies matching explicit effects  atomically, including suspended effects', async () => {
    const seen: unknown[] = [];
    const { ctx } = harness({ onStatusChanged(context, event) { seen.push({ status: context.players[1]!.status, event }); } });
    let poison!: EffectId;
    let drunk!: EffectId;
    await ctx.update(draft => {
      poison = draft.effects.create({ target: 2, kind: 'poisoned' });
      drunk = draft.effects.create({ target: 2, kind: 'drunk' });
      draft.effects.suspend(poison, { reason: 'disabled' });
    });
    seen.length = 0;
    await ctx.update(draft => draft.effects.purify(2, 'poisoned'));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ status: { drunk: true, poisoned: false }, event: { changedEffects: [poison] } });
    expect(ctx.effects.get(poison)?.state).toBe('ended');
    expect(ctx.effects.get(drunk)?.state).toBe('active');
    await ctx.update(draft => { draft.effects.resume(poison, { reason: 'disabled' }); });
    expect(ctx.effects.get(poison)?.state).toBe('ended');
    await ctx.update(draft => draft.effects.purify(2));
    expect(ctx.effects.get(drunk)?.state).toBe('ended');
    expect(ctx.players[1]!.status).toEqual({ alive: true, drunk: false, poisoned: false });
  });

  it('rolls back staged purification of effects when memory is invalid', async () => {
    const { ctx, state } = harness();
    let id!: EffectId;
    await ctx.update(draft => { id = draft.effects.create({ target: 2, kind: 'poisoned' }); });
    impair(state.players[1]!, 'drunk');
    await expect(ctx.update(draft => {
      draft.effects.purify(2);
      draft.state.usesRemaining = { invalid: -1 };
    })).rejects.toThrow();
    expect(ctx.effects.get(id)?.state).toBe('active');
    expect(ctx.players[1]!.status).toEqual({ alive: true, drunk: true, poisoned: true });
    expect(state.players[1]!.status.effects).toHaveLength(2);
  });

  it('binds simulated ability metadata and atomic state updates without falsifying owner truth', async () => {
    const gateway = createDecisionGateway();
    const { ctx } = harness({}, {}, gateway);
    const simulated = ctx.simulate('target', ['disguise', 'memory']);
    expect(simulated.self.role).toBe('source');
    expect(simulated.ability).toMatchObject({ role: 'target', mode: 'simulated' });
    expect(simulated.ability.instanceId).not.toBe(ctx.ability.instanceId);
    expect(ctx.simulate('target', ['disguise', 'memory']).ability.instanceId).toBe(simulated.ability.instanceId);
    const choice = simulated.choose.player({ prompt: 'pick', candidates: simulated.players });
    const pending = gateway.pending()[0]!;
    expect(pending.question).toMatchObject({ actorSeat: 1, roleId: 'target' });
    gateway.answer(pending.id, [2]);
    await choice;
    let id!: EffectId;
    await simulated.update(draft => { draft.state.counter = 1; id = draft.effects.create({ target: 2, kind: 'drunk' }); });
    expect(ctx.state.disguise).toEqual({ memory: { counter: 1 } });
    expect(simulated.effects.get(id)?.source.instanceId).toBe(simulated.ability.instanceId);
    await ctx.update(draft => { draft.state.disguise = { memory: { counter: 2 } }; });
    expect(simulated.state.counter).toBe(2);
    await simulated.update(draft => { draft.state.counter = 3; });
    expect(ctx.state.disguise).toEqual({ memory: { counter: 3 } });
    expect(ctx.state.counter).toBeUndefined();
  });

  it('preserves long-lived effect IDs, reasons, terminal state and incarnation after a persistence roundtrip', async () => {
    const { ctx, state, registry, pluginStates } = harness();
    let suspended!: EffectId;
    let ended!: EffectId;
    await ctx.update(draft => {
      suspended = draft.effects.create({ target: 2, kind: 'poisoned', key: 'delayed' });
      ended = draft.effects.create({ target: 2, kind: 'drunk' });
      draft.effects.suspend(suspended, { reason: 'owner-impaired' });
      draft.effects.end(ended);
      draft.state.pending = [suspended, ended];
    });
    const savedGame = JSON.parse(JSON.stringify(state)) as typeof state;
    const savedMemory = new Map<number, PluginState>(JSON.parse(JSON.stringify([...pluginStates])) as [number, PluginState][]);
    const restoredFactory = createContextFactory({
      state: savedGame, registry, pluginStates: savedMemory,
      gateway: createStubDecisionGateway(),
      random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
      deathResolver: { submit: async () => ({ actuallyDied: [], preventedBy: [], chainTriggered: [] }) },
    });
    const restored = restoredFactory.buildContext(savedGame.players[0]!);
    expect(restored.ability.instanceId).toBe(ctx.ability.instanceId);
    expect(restored.state.pending).toEqual([suspended, ended]);
    expect(restored.effects.get(suspended)).toEqual(ctx.effects.get(suspended));
    expect(restored.effects.get(ended)?.state).toBe('ended');
    let next!: EffectId;
    await restored.update(draft => {
      draft.effects.resume(suspended, { reason: 'owner-impaired' });
      draft.effects.resume(ended, { reason: 'owner-impaired' });
      next = draft.effects.create({ target: 2, kind: 'poisoned' });
    });
    expect(restored.effects.get(suspended)?.state).toBe('active');
    expect(restored.effects.get(ended)?.state).toBe('ended');
    expect(next).not.toBe(suspended);
    expect(next).not.toBe(ended);
    expect(restored.effects.get(next)?.source.instanceId).toBe(ctx.ability.instanceId);
  });
});


describe('private memory and scheduling contracts', () => {
  it('detaches and recursively freezes state while update changes future snapshots', async () => {
    const { ctx, pluginStates } = harness();
    await ctx.update(draft => { draft.state.usesRemaining = { shot: 1 }; draft.state.nested = { items: [1] }; });
    const snapshot = ctx.state;
    expect(snapshot).not.toBe(pluginStates.get(1));
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.usesRemaining)).toBe(true);
    expect(() => {
      // @ts-expect-error nested plugin memory is read-only
      snapshot.usesRemaining!.shot = 9;
    }).toThrow(TypeError);
    expect(() => (snapshot.nested as { items: number[] }).items.push(2)).toThrow(TypeError);
    await ctx.update(draft => { draft.state.usesRemaining!.shot = 0; });
    expect(snapshot.usesRemaining!.shot).toBe(1);
    expect(ctx.state.usesRemaining!.shot).toBe(0);
  });

  it('freezes truthful script metadata without exposing character implementation', () => {
    const { ctx } = harness();
    expect(ctx.scriptRoles).toEqual([{ id: 'source', team: 'demon' }, { id: 'target', team: 'townsfolk' }]);
    expect(Object.isFrozen(ctx.scriptRoles)).toBe(true);
    expect(ctx.scriptRoles.every(Object.isFrozen)).toBe(true);
  });

  it('reads missing simulated memory without initializing authoritative state', async () => {
    const { ctx, pluginStates } = harness();
    const simulated = ctx.simulate('target', ['missing', 'nested']);
    expect(simulated.state).toEqual({});
    expect(pluginStates.get(1)).toEqual({});
    await simulated.update(draft => { draft.state.ready = true; });
    expect(pluginStates.get(1)).toEqual({ missing: { nested: { ready: true } } });
  });

  it('does not adjudicate identity when candidate filters need only public refs', async () => {
    let calls = 0;
    const { ctx } = harness({}, { onIdentityRegistration(_ctx, event) { calls++; return event.truth; } });
    await expect(ctx.registration.candidates({ exclude: [1] })).resolves.toEqual([{ seat: 2, alive: true }]);
    expect(calls).toBe(0);
    await expect(ctx.registration.candidates({ team: 'townsfolk' })).resolves.toEqual([{ seat: 2, alive: true }]);
    expect(calls).toBe(1);
    await ctx.registration.identity({ seat: 2, alive: true }, 'role');
    expect(calls).toBe(1);
  });

  it('gives planners readonly player truth, detached memory and the actual ability incarnation', async () => {
    const { ctx, factory, state, registry, pluginStates } = harness();
    await ctx.update(draft => { draft.state.usesRemaining = { shot: 1 }; });
    let planned = false;
    registry.register({ id: 'source', team: 'demon', hooks: { onNightSchedule(view) {
      expect(view.ability.instanceId).toBe(ctx.ability.instanceId);
      const other = view.players.find(player => player.seat === 2)!;
      expect({ role: other.role, team: other.team, alignment: other.alignment, status: other.status }).toEqual({
        role: 'target', team: 'townsfolk', alignment: 'good', status: { alive: true, drunk: false, poisoned: false },
      });
      expect(Object.isFrozen(view.players)).toBe(true);
      expect(Object.isFrozen(other)).toBe(true);
      expect(Object.isFrozen(other.status)).toBe(true);
      expect(() => {
        // @ts-expect-error planning cannot rewrite another player's identity
        other.role = 'source';
      }).toThrow(TypeError);
      expect(() => {
        // @ts-expect-error planning cannot rewrite another player's true status
        other.status.poisoned = true;
      }).toThrow(TypeError);
      expect(Object.isFrozen(view.state)).toBe(true);
      expect(() => {
        // @ts-expect-error planning cannot edit private memory
        view.state.usesRemaining!.shot = 5;
      }).toThrow(TypeError);
      planned = true;
      return [];
    } } });
    await runNight(state, { registry, buildContext: request => factory.buildNightContext(request) });
    expect(planned).toBe(true);
    expect(pluginStates.get(1)?.usesRemaining).toEqual({ shot: 1 });
    expect(state.players[1]!.role).toBe('target');
    expect(statusOf(state.players[1]!).poisoned).toBe(false);
  });
});
