import { describe, expect, it } from 'vitest';
import { createDayBus } from '../src/day/day-bus.js';
import type { AbilityRef } from '../src/death/death-intent.js';
import { createDeathResolver } from '../src/death/death-resolver.js';
import { impair } from './effect-fixture.js';
import { createContextFactory } from '../src/engine/context.js';
import type { ContextFactory } from '../src/engine/context.js';
import { runNight } from '../src/night/night-pipeline.js';
import type { CharacterHooks, VoteDraft } from '../src/plugin/hooks.js';
import { evaluateWinCondition } from '../src/rules/win-condition.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

/** The host supplies truthful mechanics; trusted characters own impairment policy. */
function harness(hooks: CharacterHooks, answers: readonly unknown[] = []) {
  const players = [testPlayer(1, { role: 'actor' }), testPlayer(2, { role: 'target' }), testPlayer(3, { role: 'target' })];
  impair(players[0]!, 'poisoned');
  const state = testState('night', 0, players);
  const registry = makeRegistry([
    { id: 'actor', team: 'townsfolk', hooks, firstNightOrder: 10, order: 10 },
    { id: 'target', team: 'townsfolk', hooks: {} },
  ]);
  let factory!: ContextFactory;
  const death = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player) });
  factory = createContextFactory({
    state, registry, deathResolver: death,
    pluginStates: new Map(players.map(player => [player.seat, {}])),
    gateway: createStubDecisionGateway(answers),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const buildContext = factory.buildContext;
  return { state, players, registry, factory, death, buildContext };
}

describe('trusted character impairment boundary', () => {
  it('runs impaired night hooks with truthful reads, exact output, and real death outcomes', async () => {
    const observations: unknown[] = [];
    const h = harness({ async onFirstNight(ctx) {
      const target = await ctx.choose.player({ prompt: 'pick', candidates: ctx.players.filter(player => player.seat !== ctx.self.seat) });
      observations.push(ctx.self.status, ctx.players[0]!.status, { seat: ctx.self.seat, role: ctx.self.role, team: ctx.self.team, alignment: ctx.self.alignment });
      await ctx.inform({ type: 'evilNeighborCount', count: ctx.self.status.poisoned ? 1 : 0 });
      observations.push(await ctx.kill(target));
    } }, [[2]]);
    await runNight(h.state, { registry: h.registry, buildContext: request => h.factory.buildNightContext(request) });
    expect(observations.slice(0, 3)).toEqual([
      { alive: true, drunk: false, poisoned: true },
      { alive: true, drunk: false, poisoned: true },
      { seat: 1, role: 'actor', team: 'townsfolk', alignment: 'good' },
    ]);
    expect(observations[3]).toMatchObject({ actuallyDied: [{ seat: 2, alive: false }] });
    expect(h.players[1]!.alive).toBe(false);
    expect(h.state.journal.entries.find(entry => entry.event.type === 'information.received')?.event).toMatchObject({actualMessage:{ type: 'evilNeighborCount', count: 1 }});
  });

  it('lets a character consume impaired choices and explicitly suppress its effect', async () => {
    const selected: number[] = [];
    const h = harness({ async onFirstNight(ctx) {
      const target = await ctx.choose.player({ prompt: 'pick', candidates: ctx.players });
      selected.push(target.seat);
      if (ctx.self.status.drunk || ctx.self.status.poisoned || ctx.ability.mode === 'simulated') return;
      await ctx.kill(target);
    } }, [[2]]);
    await runNight(h.state, { registry: h.registry, buildContext: request => h.factory.buildNightContext(request) });
    expect(selected).toEqual([2]);
    expect(h.players[1]!.alive).toBe(true);
  });

  it('delivers day hooks with real operations and truthful status', async () => {
    const h = harness({ async onNomination(ctx, event) {
      expect(ctx.self.status.poisoned).toBe(true);
      await ctx.kill(event.nominee);
    } });
    const bus = createDayBus(h.state, { registry: h.registry, buildContext: h.buildContext });
    await bus.emit({ type: 'nomination', nominator: { seat: 1, alive: true }, nominee: { seat: 2, alive: true } });
    expect(h.players[1]!.alive).toBe(false);
  });

  it('runs impaired death triggers and cleanup with truthful dead-owner snapshots', async () => {
    const seen: unknown[] = [];
    const h = harness({ async onDeath(ctx) {
      seen.push(ctx.self.status);
      await ctx.kill(ctx.players[1]!);
    }, async onAbilityLost(ctx, event) { seen.push({ alive: ctx.self.alive, reason: event.reason }); } });
    const result = await h.death.submit({ target: { seat: 1, alive: true }, source: 'host' as AbilityRef, sourceSeat: null, tags: [] });
    expect(seen).toEqual([{ alive: false, drunk: false, poisoned: true }, { alive: false, reason: 'death' }]);
    expect(result.actuallyDied.map(player => player.seat)).toEqual([1, 2]);
  });

  it('consults an impaired will-death hook and preserves its redirect verdict', async () => {
    const h = harness({ onWillDeath(ctx, intent, phase) {
      expect(ctx.self.status.poisoned).toBe(true);
      expect(intent.target.seat).toBe(1);
      expect(phase).toBe('night');
      return true;
    } });
    const result = await h.death.submit({ target: { seat: 1, alive: true }, source: 'host' as AbilityRef, sourceSeat: null, tags: [] });
    expect(result.actuallyDied).toEqual([]);
    expect(result.preventedBy).toEqual([{ player: { seat: 1, alive: true }, plugin: 'actor' }]);
    expect(h.players[0]!.alive).toBe(true);
  });

  it('consults impaired status and registration responders without rewriting their answers', async () => {
    const seen: string[] = [];
    const h = harness({
      onStatusRegistration(ctx, event) { seen.push(`status:${ctx.self.status.poisoned}`); return { ...event.truth, drunk: true }; },
      onIdentityRegistration(ctx, event) { seen.push(`registration:${ctx.self.status.poisoned}`); return { ...event.truth, role: 'target' }; },
    });
    const query = h.factory.buildContext(h.players[1]!).registration;
    await expect(query.status({ seat: 1, alive: true })).resolves.toEqual({ alive: true, drunk: true, poisoned: true });
    await expect(query.identity({ seat: 1, alive: true }, 'role')).resolves.toMatchObject({ role: 'target' });
    expect(seen).toEqual(['status:true', 'registration:true']);
  });

  it('consults impaired passive verdicts and preserves their real settlement', async () => {
    const seen: string[] = [];
    const h = harness({ passive: {
      deathImmunity(ctx) { seen.push(`death:${ctx.self.status.poisoned}`); return true; },
      voteSettlement(ctx, draft) { seen.push(`vote:${ctx.self.status.poisoned}`); draft.ballots[0]!.votes = 0; return true; },
    } });
    const death = await h.death.submit({ target: { seat: 2, alive: true }, source: 'host' as AbilityRef, sourceSeat: null, tags: [] });
    expect(death.actuallyDied).toEqual([]);
    expect(h.players[1]!.alive).toBe(true);
    const draft: VoteDraft = {
      nominator: { seat: 1, alive: true }, nominee: { seat: 2, alive: true }, ballots: [{ voter: { seat: 3, alive: true }, votes: 1 }],
    };
    const bus = createDayBus(h.state, { registry: h.registry, buildContext: h.buildContext });
    await expect(bus.settleVotes(draft)).resolves.toBe(true);
    expect(draft.ballots[0]!.votes).toBe(0);
    expect(seen).toEqual(['death:true', 'vote:true']);
  });

  it('consults impaired win-condition code with truthful context', async () => {
    const h = harness({ winCondition(ctx) { expect(ctx.self.status.poisoned).toBe(true); return 'defer'; } });
    await expect(evaluateWinCondition(h.state, { registry: h.registry, buildContext: h.buildContext }, {
      trigger: 'dawn', base: { winner: 'good', reason: 'test' },
    })).resolves.toEqual({ deferred: true, verdict: null });
  });
});
