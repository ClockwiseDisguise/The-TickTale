import { trustedContextFields } from './trusted-context-fields.js';
import { describe, expect, it } from 'vitest';
import type { AbilityRef } from '../src/death/death-intent.js';
import type { DeathResolver } from '../src/death/death-resolver.js';
import { createDeathResolver } from '../src/death/death-resolver.js';
import { findPlayer } from '../src/domain/game-state.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import { PublicClaimError } from '../src/day/public-claim.js';
import type { ContextFactory, ContextOptions } from '../src/engine/context.js';
import { createGameLoop, GameLoopError } from '../src/engine/game-loop.js';
import { PhaseTransitionError } from '../src/engine/phase-machine.js';
import type { NightControl } from '../src/night/night-control.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks } from '../src/plugin/hooks.js';
import type { ChooseContext, PluginContext } from '../src/plugin/plugin-context.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import type { PendingDecision } from '../src/ports/decision-gateway.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { recordGameEvent } from '../src/journal/index.js';

function makePlugin(
  id: string,
  hooks: Partial<CharacterHooks>,
  team: CharacterPlugin['team'] = 'townsfolk',
  values: { readonly order?: number; readonly firstNightOrder?: number } = {},
): CharacterPlugin {
  return { id, team, hooks: hooks as CharacterHooks, ...values };
}

interface LoopHarness {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly gateway: ReturnType<typeof createDecisionGateway>;
  readonly deathResolver: DeathResolver;
  readonly loop: ReturnType<typeof createGameLoop>;
  /** 夜晚构建器收到的每个选项，按构建顺序。 */
  readonly nightOptions: (ContextOptions | undefined)[];
  readonly opened: PendingDecision[];
}

function makeLoop(state: GameState, plugins: readonly CharacterPlugin[]): LoopHarness {
  const registry = makeRegistry(plugins);
  const opened: PendingDecision[] = [];
  const gateway = createDecisionGateway({ onOpened: (decision) => opened.push(decision) });
  const nightOptions: (ContextOptions | undefined)[] = [];

  let deathResolver: DeathResolver;

  const buildContext = (player: Player): PluginContext => {
    const current = findPlayer(state, player.seat);
    if (!current) {
      throw new Error(`no player occupies seat ${player.seat}`);
    }
    return {
      ...trustedContextFields(state, player, {}, registry),
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      setup: { choices: {}, initialOutsiderCount: 0 },
      night: {} as NightControl,
      kill: async (target, options) =>
        deathResolver.submit({
          target,
          source: `test:${player.seat}` as AbilityRef,
          sourceSeat: options?.sourceSeat ?? player.seat,
          tags: options?.tags ?? [],
        }),
      revive: async () => {},
      changeRole: async () => {},
    };
  };

  deathResolver = createDeathResolver(state, { registry, buildContext });

  const contexts: ContextFactory = {
    systemView: () => { throw new Error('this harness has no system abilities'); },
    runSystemAction: async () => { throw new Error('this harness has no system abilities'); },
    prepareDeclarationRegistration: async () => { throw new Error('this harness has no declaration registration metadata'); },
    buildContext,
    buildNightContext: (request, options) => {
      nightOptions.push(options);
      const base = buildContext(request.owner);
      return {
        ...base,
        self: { ...base.self, role: request.role },
        nightNumber: request.nightNumber,
        night: request.night,
      };
    },
  };

  return {
    state,
    registry,
    gateway,
    deathResolver,
    loop: createGameLoop({ state, registry, gateway, deathResolver, contexts }),
    nightOptions,
    opened,
  };
}

async function waitFor(
  gateway: LoopHarness['gateway'],
  atLeast: number,
): Promise<readonly PendingDecision[]> {
  for (let i = 0; i < 100; i += 1) {
    const pending = gateway.pending();
    if (pending.length >= atLeast) {
      return pending;
    }
    await Promise.resolve();
  }
  throw new Error(`expected ${atLeast} open decisions, got ${gateway.pending().length}`);
}

describe('game loop', () => {
  it('executes independently, then ends the day without repeating execution', async () => {
    const dusk: number[] = [];
    const state = testState('day', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2, { role: 'watcher' }),
      testPlayer(3, { role: 'watcher' }),
      testPlayer(4, { role: 'watcher' }),
      testPlayer(5, { role: 'watcher' }),
    ]);
    state.dayState.pendingExecution = 2;
    const h = makeLoop(state, [
      makePlugin('imp', {}, 'demon'),
      makePlugin('watcher', { onDusk: async (ctx) => { dusk.push(ctx.self.seat); } }),
    ]);

    const executed = await h.loop.execute();

    expect(executed.checkpoints).toEqual([
      { trigger: 'execution', deferred: false, verdict: null },
    ]);
    expect(state.phase).toBe('day');
    expect(state.dayState.dayEnded).toBe(false);
    expect(state.dayState.pendingExecution).toBeNull();
    expect(state.players[1]!.alive).toBe(false);
    expect(dusk).toEqual([]);

    const ended = await h.loop.endDay();
    expect(ended.checkpoints).toEqual([{ trigger: 'dusk', deferred: false, verdict: null }]);
    expect(state.dayState.dayEnded).toBe(true);
    expect(dusk).toEqual([3, 4, 5]);
    expect(state.journal.entries.filter((entry) => entry.event.type === 'execution.resolved')).toHaveLength(1);
  });

  it('rejects independent execution after the day has ended', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, []);
    await h.loop.endDay();
    await expect(h.loop.execute()).rejects.toThrow('after the day has ended');
  });

  it('does not run an execution checkpoint when nothing is pending', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, []);
    expect(await h.loop.execute()).toEqual({ ended: false, verdict: null, checkpoints: [] });
    expect(state.dayState.dayEnded).toBe(false);
  });

  it('runs the first night and tags demon actions with demon-ability', async () => {
    const seen: { seat: number; role: string; night: number }[] = [];
    const imp = makePlugin(
      'imp',
      {
        onFirstNight: async (ctx) => {
          seen.push({ seat: ctx.self.seat, role: ctx.self.role, night: ctx.nightNumber });
        },
      },
      'demon',
      { firstNightOrder: 1 },
    );
    const state = testState('night', 0, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2),
      testPlayer(3),
    ]);
    const h = makeLoop(state, [imp]);

    const result = await h.loop.start();

    expect(result).toEqual({ ended: false, verdict: null, checkpoints: [] });
    expect(seen).toEqual([{ seat: 1, role: 'imp', night: 1 }]);
    expect(h.nightOptions).toEqual([{ tags: ['demon-ability'] }]);
  });

  it('refuses to start the first night twice', async () => {
    const state = testState('night', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, []);

    await expect(h.loop.start()).rejects.toThrow(GameLoopError);
  });

  it('announces night deaths at dawn, then enters daytime and dispatches onDawn', async () => {
    const dawned: number[] = [];
    const watcher = makePlugin('watcher', {
      onDawn: async (ctx) => {
        dawned.push(ctx.self.seat);
      },
    });
    const state = testState('night', 1, [
      testPlayer(1, { role: 'watcher' }),
      testPlayer(2, { role: 'watcher', alive: false }),
      testPlayer(3, { role: 'watcher' }),
      testPlayer(4, { role: 'watcher' }),
    ]);
    const h = makeLoop(state, [watcher]);

    const result = await h.loop.enterDay();

    expect(result).toEqual({
      ended: false,
      verdict: null,
      checkpoints: [{ trigger: 'dawn', deferred: false, verdict: null }],
    });
    expect(state).toMatchObject({ phase: 'day', dayNumber: 2 });
    expect(dawned).toEqual([1, 3, 4]);
    expect(state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind])).toEqual([
      ['phase.changed', 'public'],
      ['life.announced', 'public'],
    ]);
    expect(state.journal.entries[0]).toMatchObject({ day: 2, phase: 'day' });
    expect(state.journal.entries[1]!.event).toEqual({type:'life.announced',seat:2,alive:false,atDawn:true});
  });

  it('ends at dawn without entering daytime but still announces the night death', async () => {
    const dawned: number[] = [];
    const imp = makePlugin('imp', {}, 'demon');
    const watcher = makePlugin('watcher', {
      onDawn: async (ctx) => {
        dawned.push(ctx.self.seat);
      },
    });
    const state = testState('night', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil', alive: false }),
      testPlayer(2, { role: 'watcher' }),
      testPlayer(3, { role: 'watcher' }),
    ]);
    const h = makeLoop(state, [imp, watcher]);

    const result = await h.loop.enterDay();

    expect(result.ended).toBe(true);
    expect(result.verdict).toEqual({ winner: 'good', reason: 'all-demons-dead' });
    expect(result.checkpoints).toEqual([
      {
        trigger: 'dawn',
        deferred: false,
        verdict: { winner: 'good', reason: 'all-demons-dead' },
      },
    ]);
    expect(state).toMatchObject({ phase: 'night', dayNumber: 1, status: 'ended' });
    expect(state.journal.revealed).toBe(true);
    expect(h.gateway.closed).toBe(true);
    expect(dawned).toEqual([]);
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual(['life.announced','game.ended']);
    expect(state.journal.entries[0]!.event).toEqual({type:'life.announced',seat:1,alive:false,atDawn:false});
  });

  it('ends the day with execution and dusk, then opens the night on a later command', async () => {
    const dusk: number[] = [];
    const nightActors: number[] = [];
    const imp = makePlugin('imp', {}, 'demon');
    const watcher = makePlugin(
      'watcher',
      {
        onDusk: async (ctx) => {
          dusk.push(ctx.self.seat);
        },
        onNight: async (ctx) => {
          nightActors.push(ctx.self.seat);
        },
      },
      'townsfolk',
      { order: 10 },
    );
    const state = testState('day', 2, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2, { role: 'watcher' }),
      testPlayer(3, { role: 'watcher' }),
      testPlayer(4, { role: 'watcher' }),
    ]);
    state.dayState.pendingExecution = 2;
    const h = makeLoop(state, [imp, watcher]);

    const ended = await h.loop.endDay();

    expect(ended).toEqual({
      ended: false,
      verdict: null,
      checkpoints: [
        { trigger: 'execution', deferred: false, verdict: null },
        { trigger: 'dusk', deferred: false, verdict: null },
      ],
    });
    expect(state).toMatchObject({ phase: 'day', dayNumber: 2 });
    expect(state.dayState.dayEnded).toBe(true);
    expect(state.players[1]!.alive).toBe(false);
    expect(state.dayState.pendingExecution).toBeNull();
    expect(dusk).toEqual([3, 4]);
    expect(nightActors).toEqual([]);
    expect(state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind])).toEqual([
      ['life.changed', 'truth'],
      ['death.resolved','truth'],
      ['execution.resolved', 'public'],
      ['life.announced', 'public'],
    ]);

    const result = await h.loop.enterNight();

    expect(result).toEqual({ ended: false, verdict: null, checkpoints: [] });
    expect(state).toMatchObject({ phase: 'night', dayNumber: 2 });
    expect(nightActors).toEqual([3, 4]);
    expect(state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind])).toEqual([
      ['life.changed', 'truth'],
      ['death.resolved','truth'],
      ['execution.resolved', 'public'],
      ['life.announced', 'public'],
      ['phase.changed', 'public'],
    ]);
    expect(state.journal.entries[4]!).toMatchObject({ day: 2, phase: 'night' });
  });

  it('ends at the execution checkpoint and skips dusk and the night', async () => {
    const dusk: number[] = [];
    const imp = makePlugin('imp', {}, 'demon');
    const watcher = makePlugin('watcher', {
      onDusk: async (ctx) => {
        dusk.push(ctx.self.seat);
      },
    });
    const state = testState('day', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2, { role: 'watcher' }),
      testPlayer(3, { role: 'watcher' }),
    ]);
    state.dayState.pendingExecution = 1;
    const h = makeLoop(state, [imp, watcher]);

    const result = await h.loop.endDay();

    expect(result).toEqual({
      ended: true,
      verdict: { winner: 'good', reason: 'all-demons-dead' },
      checkpoints: [
        {
          trigger: 'execution',
          deferred: false,
          verdict: { winner: 'good', reason: 'all-demons-dead' },
        },
      ],
    });
    expect(state).toMatchObject({ phase: 'day', dayNumber: 1, status: 'ended' });
    expect(state.dayState.dayEnded).toBe(false);
    expect(dusk).toEqual([]);
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual([
      'life.changed',
      'death.resolved',
      'execution.resolved',
      'life.announced',
      'game.ended',
    ]);
  });

  it('enters night without an execution checkpoint when nothing is pending', async () => {
    const nightActors: number[] = [];
    const imp = makePlugin('imp', {}, 'demon');
    const watcher = makePlugin(
      'watcher',
      {
        onNight: async (ctx) => {
          nightActors.push(ctx.self.seat);
        },
      },
      'townsfolk',
      { order: 5 },
    );
    const state = testState('day', 3, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2, { role: 'watcher' }),
      testPlayer(3, { role: 'watcher' }),
      testPlayer(4, { role: 'watcher' }),
    ]);
    const h = makeLoop(state, [imp, watcher]);

    const ended = await h.loop.endDay();

    expect(ended.checkpoints).toEqual([{ trigger: 'dusk', deferred: false, verdict: null }]);
    expect(state.phase).toBe('day');
    expect(nightActors).toEqual([]);

    const result = await h.loop.enterNight();

    expect(result).toEqual({ ended: false, verdict: null, checkpoints: [] });
    expect(state).toMatchObject({ phase: 'night', dayNumber: 3 });
    expect(nightActors).toEqual([2, 3, 4]);
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual(['phase.changed']);
  });

  it('ends at the dusk checkpoint before entering night', async () => {
    const dusk: number[] = [];
    const doomsayer = makePlugin('doomsayer', {
      onDusk: async (ctx) => {
        dusk.push(ctx.self.seat);
      },
      winCondition: (_ctx, event) =>
        event.trigger === 'dusk' ? { winner: 'evil', reason: 'nightfall' } : null,
    });
    const state = testState('day', 4, [
      testPlayer(1, { role: 'doomsayer' }),
      testPlayer(2, { role: 'doomsayer' }),
      testPlayer(3, { role: 'doomsayer' }),
      testPlayer(4, { role: 'doomsayer' }),
    ]);
    const h = makeLoop(state, [doomsayer]);

    const result = await h.loop.endDay();

    expect(result).toEqual({
      ended: true,
      verdict: { winner: 'evil', reason: 'nightfall' },
      checkpoints: [
        {
          trigger: 'dusk',
          deferred: false,
          verdict: { winner: 'evil', reason: 'nightfall' },
        },
      ],
    });
    expect(state).toMatchObject({ phase: 'day', dayNumber: 4, status: 'ended' });
    expect(dusk).toEqual([1, 2, 3, 4]);
    expect(state.journal.entries.map(e=>e.event.type)).toEqual(['rule.applied','rule.applied','rule.applied','rule.applied','game.ended']);
    expect(h.gateway.closed).toBe(true);
  });

  it('refuses to enter night before the day has ended', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, []);

    await expect(h.loop.enterNight()).rejects.toThrow(PhaseTransitionError);
    expect(state.phase).toBe('day');
    expect(state.journal.entries).toEqual([]);
  });

  it('refuses to end the day twice', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, []);

    await h.loop.endDay();

    await expect(h.loop.endDay()).rejects.toThrow('endDay has already run today');
  });

  it('runs the public-claim checkpoint and announces daytime deaths immediately', async () => {
    const hunter = makePlugin('hunter', {
      onPublicClaim: async (ctx, event) => {
        if (event.claim.type === 'custom' && event.claim.tag === 'shoot') {
          await ctx.kill({ seat: 3, alive: true }, { tags: ['pierce'] });
        }
      },
    });
    const state = testState('day', 1, [
      testPlayer(1, { role: 'hunter' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const h = makeLoop(state, [hunter]);

    const result = await h.loop.publicClaim({
      player: 1,
      claim: { type: 'custom', tag: 'shoot' },
    });

    expect(result).toEqual({
      ended: false,
      verdict: null,
      checkpoints: [{ trigger: 'publicClaim', deferred: false, verdict: null }],
    });
    expect(state.players[2]!.alive).toBe(false);
    expect(state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind])).toEqual([
      ['public.claim', 'public'],
      ['life.changed', 'truth'],
      ['death.resolved','truth'],
      ['life.announced', 'public'],
    ]);
  });

  it('pierces immunities with the storyteller kill and runs the death checkpoint', async () => {
    const immortal = makePlugin('immortal', {
      passive: { deathImmunity: () => true },
    });
    const state = testState('day', 1, [
      testPlayer(1, { role: 'immortal' }),
      testPlayer(2, { role: 'immortal' }),
      testPlayer(3, { role: 'immortal' }),
      testPlayer(4, { role: 'immortal' }),
    ]);
    const h = makeLoop(state, [immortal]);

    const result = await h.loop.storytellerKill(2);

    expect(result).toEqual({
      ended: false,
      verdict: null,
      checkpoints: [{ trigger: 'death', deferred: false, verdict: null }],
    });
    expect(state.players[1]!.alive).toBe(false);
    expect(state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind, entry.event])).toEqual([
      ['life.changed','truth',{type:'life.changed',seat:2,alive:false}],
      ['death.resolved', 'truth', {
        type: 'death.resolved', seat: 2, outcome: 'killed', tags: ['pierce'], sourceSeat: null,
        bypassedPreventions: [
          { seat: 1, role: 'immortal' },
          { seat: 2, role: 'immortal' },
          { seat: 3, role: 'immortal' },
          { seat: 4, role: 'immortal' },
        ],
      }],
      ['life.announced','public',{type:'life.announced',seat:2,alive:false,atDawn:false}],
    ]);
  });

  it('treats endNominations as a signal and leaves the pending execution alone', async () => {
    const state = testState('day', 3, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    state.dayState.pendingExecution = 2;
    const h = makeLoop(state, []);

    const result = await h.loop.endNominations();

    expect(result).toEqual({ ended: false, verdict: null, checkpoints: [] });
    expect(state.dayState.pendingExecution).toBe(2);
    expect(state.players[1]!.alive).toBe(true);
  });

  it('runs a nomination through the shared gateway and records the pending execution', async () => {
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const h = makeLoop(state, []);

    const pending = h.loop.nominate({ nominator: 1, nominee: 2 });
    const decisions = await waitFor(h.gateway, 4);
    for (const decision of decisions) {
      h.gateway.answer(decision.id, 'inFavor');
    }
    const { outcome } = await pending;

    expect(outcome.result).toBe('passed');
    expect(state.dayState.pendingExecution).toBe(2);
  });

  it('executes the nominator immediately and closes nominations when a nomination is interrupted', async () => {
    const virgin = makePlugin('virgin', {
      onNomination: async (ctx, event) =>
        event.nominee.seat === ctx.self.seat
          ? { immediateExecution: event.nominator }
          : undefined,
    });
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2, { role: 'virgin' }),
      testPlayer(3),
      testPlayer(4),
    ]);
    const h = makeLoop(state, [virgin]);

    const { outcome, result } = await h.loop.nominate({ nominator: 1, nominee: 2 });

    expect(outcome).toMatchObject({
      interrupted: true,
      votes: 0,
      executionSeat: 1,
    });
    // 只跑处决检查点：处决关闭提名，但白天由说书人的 endDay 收尾。
    expect(result.ended).toBe(false);
    expect(result.checkpoints.map((checkpoint) => checkpoint.trigger)).toEqual([
      'execution',
    ]);
    expect(state.players[0]!.alive).toBe(false);
    expect(state.dayState.executedToday).toBe(true);
    expect(state.dayState.dayEnded).toBe(false);
    expect(state.dayState.pendingExecution).toBeNull();
    expect(state.dayState.nominations).toEqual([]);
    expect(h.gateway.pending()).toEqual([]);
    expect(
      state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind]),
    ).toEqual([
      ['nomination.made', 'public'],
      ['life.changed', 'truth'],
      ['death.resolved','truth'],
      ['execution.resolved', 'public'],
      ['life.announced', 'public'],
    ]);

    // 处决一旦发生，今天的其余提名一律关闭。
    await expect(
      h.loop.nominate({ nominator: 3, nominee: 4 }),
    ).rejects.toThrow('nominations are closed');

    const ended = await h.loop.endDay();
    expect(ended.checkpoints).toEqual([{ trigger: 'dusk', deferred: false, verdict: null }]);
    expect(state.dayState.dayEnded).toBe(true);
    await expect(h.loop.enterNight()).resolves.toMatchObject({ ended: false });
    expect(state.phase).toBe('night');
  });

  it('discards a pending execution when an interrupted nomination executes first', async () => {
    const virgin = makePlugin('virgin', {
      onNomination: async (ctx, event) =>
        event.nominee.seat === ctx.self.seat
          ? { immediateExecution: event.nominator }
          : undefined,
    });
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2, { role: 'virgin' }),
      testPlayer(3),
      testPlayer(4),
    ]);
    // 当天早些时候的提名已经通过，处决还没结算。
    state.dayState.pendingExecution = 2;
    const h = makeLoop(state, [virgin]);

    const { outcome } = await h.loop.nominate({ nominator: 1, nominee: 2 });
    expect(outcome.interrupted).toBe(true);

    // 立即处决取代了待处决项，入夜不会因残留的待处决项被卡住。
    expect(state.dayState.pendingExecution).toBeNull();
    expect(state.dayState.executedToday).toBe(true);
    expect(state.players[1]!.alive).toBe(true);

    await h.loop.endDay();
    await expect(h.loop.enterNight()).resolves.toMatchObject({ ended: false });
    expect(state.phase).toBe('night');
  });

  it('forceEnd adopts the storyteller verdict without consulting plugins', () => {
    let asked = 0;
    const meddler = makePlugin('meddler', {
      winCondition: () => {
        asked += 1;
        return { winner: 'good', reason: 'plugin verdict' };
      },
    });
    const state = testState('day', 1, [testPlayer(1, { role: 'meddler' }), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, [meddler]);

    const result = h.loop.forceEnd({ winner: 'evil', reason: 'storyteller says so' });

    expect(result).toEqual({
      ended: true,
      verdict: { winner: 'evil', reason: 'storyteller says so' },
      checkpoints: [],
    });
    expect(state).toMatchObject({
      status: 'ended',
      verdict: { winner: 'evil', reason: 'storyteller says so' },
    });
    expect(state.journal.revealed).toBe(true);
    expect(h.gateway.closed).toBe(true);
    expect(asked).toBe(0);
  });

  it('rejects daytime commands at night and every command after the game ends', async () => {
    const state = testState('night', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2),
      testPlayer(3),
    ]);
    const h = makeLoop(state, [makePlugin('imp', {}, 'demon')]);

    await expect(h.loop.nominate({ nominator: 1, nominee: 2 })).rejects.toThrow(GameLoopError);
    await expect(h.loop.endNominations()).rejects.toThrow(GameLoopError);
    await expect(h.loop.publicClaim({ player: 1, claim: { type: 'statement', text: 'hi' } })).rejects.toThrow(
      GameLoopError,
    );

    h.loop.forceEnd({ winner: 'good', reason: 'called' });

    await expect(h.loop.nominate({ nominator: 1, nominee: 2 })).rejects.toThrow(GameLoopError);
    await expect(h.loop.storytellerKill(2)).rejects.toThrow(GameLoopError);
    await expect(h.loop.enterDay()).rejects.toThrow(GameLoopError);
    await expect(h.loop.enterNight()).rejects.toThrow(GameLoopError);
  });

  it('delegates illegal phase transitions to the phase machine', async () => {
    const state = testState('day', 2, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const h = makeLoop(state, []);

    await expect(h.loop.enterDay()).rejects.toThrow(PhaseTransitionError);
  });

  it('lets day-module errors propagate unchanged', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { alive: false }),
      testPlayer(2),
      testPlayer(3),
    ]);
    const h = makeLoop(state, []);
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });

    await expect(
      h.loop.publicClaim({ player: 1, claim: { type: 'statement', text: 'hi' } }),
    ).rejects.toThrow(PublicClaimError);
  });
});
