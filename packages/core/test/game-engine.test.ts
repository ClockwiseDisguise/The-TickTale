import { describe, expect, it } from 'vitest';
import { createInteractionRegistry, projectGameView } from '../src/index.js';
import { CommandError } from '../src/engine/command.js';
import type { Command, PlayerActor, StorytellerActor } from '../src/engine/command.js';
import { createGameEngine, GameEngineError } from '../src/engine/game-engine.js';
import type { GameEngine } from '../src/engine/game-engine.js';
import type { StartGameRequest } from '../src/engine/game-options.js';
import type { GameId } from '../src/domain/ids.js';
import { UNLIMITED_VOTES } from '../src/domain/player.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks } from '../src/plugin/hooks.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import type { PendingDecision } from '../src/ports/decision-gateway.js';
import type { RandomSource } from '../src/ports/random-source.js';
import { SetupError } from '../src/rules/setup.js';
import type { PlayerKnownIdentity } from '../src/view/player-view.js';
import { makeRegistry } from './night-test-kit.js';

const storyteller: StorytellerActor = { kind: 'storyteller' };
const player = (seat: number): PlayerActor => ({ kind: 'player', seat });

function plugin(
  id: string,
  team: CharacterPlugin['team'],
  hooks: Partial<CharacterHooks> = {},
  values: { readonly order?: number; readonly firstNightOrder?: number } = {},
): CharacterPlugin {
  return { id, team, hooks: hooks as CharacterHooks, ...values };
}

const basePlugins = (): CharacterPlugin[] => [
  plugin('washerwoman', 'townsfolk'),
  plugin('librarian', 'townsfolk'),
  plugin('investigator', 'townsfolk'),
  plugin('poisoner', 'minion'),
  plugin('imp', 'demon'),
];

const random: RandomSource = {
  next: () => 0,
  int: (minInclusive) => minInclusive,
  pick: (items) => items[0]!,
  shuffle: (items) => items,
};

interface Harness {
  readonly engine: GameEngine;
  readonly registry: CharacterRegistry;
  readonly gateway: ReturnType<typeof createDecisionGateway>;
  readonly opened: PendingDecision[];
}

function makeEngine(plugins: readonly CharacterPlugin[] = basePlugins()): Harness {
  const registry = makeRegistry(plugins);
  const opened: PendingDecision[] = [];
  const gateway = createDecisionGateway({
    onOpened: (decision) => opened.push(decision),
  });
  return {
    engine: createGameEngine({ registry, gateway, random }),
    registry,
    gateway,
    opened,
  };
}

function startRequest(overrides: Partial<StartGameRequest> = {}): StartGameRequest {
  return {
    gameId: 'game-1' as GameId,
    script: {
      roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'],
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      { seat: 1, role: 'washerwoman' },
      { seat: 2, role: 'librarian' },
      { seat: 3, role: 'investigator' },
      { seat: 4, role: 'poisoner' },
      { seat: 5, role: 'imp' },
    ],
    options: { spectatorVisibility: 'public' },
    ...overrides,
  };
}

async function waitFor(
  gateway: Harness['gateway'],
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

describe('game engine', () => {
  it('分别记录抵消的固定与可选开局调整，玩家不可见', async () => {
    const { engine } = makeEngine(basePlugins().map(p => p.team === 'minion'
      ? { ...p, setup: { outsiderDelta: [-1, 1] } }
      : p.team === 'demon' ? { ...p, setup: { outsiderDelta: 1 } } : p));
    await engine.start(startRequest({ outsiderChoices: new Map([[4, -1]]) }));
    expect(engine.state.journal.entries.filter(e => e.event.type === 'setup.applied')).toMatchObject([
      { actorSeat: 4, audience: { kind: 'truth' }, event: { rule: 'outsiderDelta', countDelta: -1 } },
      { actorSeat: 5, audience: { kind: 'truth' }, event: { rule: 'outsiderDelta', countDelta: 1 } },
    ]);
  });

  it('rejects an unsupported interaction selected by the script before initialization', async () => {
    const interactions = createInteractionRegistry([{
      id: 'unsupported-pair', participants: ['washerwoman', 'librarian'], revision: 'r1',
      source: {url: 'https://example.com/r1', checkedAt: '2026-12-06'},
      publicText: '尚未支持的规则', support: 'unsupported', hooks: {},
    }], 'rules-1');
    const registry = {...makeRegistry(basePlugins()), interactions};
    const engine = createGameEngine({registry, gateway: createDecisionGateway(), random});
    await expect(engine.start(startRequest())).rejects.toThrow(/unsupported.*unsupported-pair/i);
    expect(engine.initialized).toBe(false);
  });

  it('initializes authoritative state and runs the first night', async () => {
    const nightRuns: number[] = [];
    const plugins = basePlugins();
    plugins[4] = plugin(
      'imp',
      'demon',
      {
        onFirstNight: async (ctx) => {
          nightRuns.push(ctx.self.seat);
          await ctx.inform({ type: 'noMinions' });
        },
      },
      { firstNightOrder: 1 },
    );
    const { engine } = makeEngine(plugins);

    const result = await engine.start(
      startRequest({
        seats: [
          { seat: 4, role: 'poisoner' },
          { seat: 1, role: 'washerwoman', alignment: 'evil' },
          { seat: 5, role: 'imp' },
          { seat: 2, role: 'librarian' },
          { seat: 3, role: 'investigator' },
        ],
        options: { spectatorVisibility: 'storyteller' },
      }),
    );

    const state = engine.state;
    expect(state.players.map((entry) => entry.seat)).toEqual([1, 2, 3, 4, 5]);
    expect(state.players.map((entry) => entry.role)).toEqual([
      'washerwoman',
      'librarian',
      'investigator',
      'poisoner',
      'imp',
    ]);
    expect(state.players.map((entry) => entry.alignment)).toEqual([
      'evil',
      'good',
      'good',
      'evil',
      'evil',
    ]);
    expect(state.players.every((entry) => entry.alive && entry.votes === UNLIMITED_VOTES)).toBe(true);
    expect(JSON.parse(JSON.stringify(state)).players[0].votes).toBe(UNLIMITED_VOTES);
    expect(state.players.every((entry) => entry.status.effects.length === 0)).toBe(true);
    expect(state.setup).toEqual({ spectatorVisibility: 'storyteller', initialOutsiderCount:0 });
    expect(state.phase).toBe('night');
    expect(state.dayNumber).toBe(0);
    expect(state.status).toBe('running');
    expect(state.verdict).toBeNull();
    expect(state.dayState).toEqual({ nominations: [], pendingExecution: null, executedToday: false, dayEnded: false });
    expect(nightRuns).toEqual([5]);
    expect(state.journal.entries).toHaveLength(7);
    expect(state.journal.entries[6]!.audience).toEqual({ kind: 'seat', seat: 5 });
    expect(result).toEqual({ ended: false, verdict: null, checkpoints: [] });
  });

  it('rejects an invalid setup and leaves the engine unstarted', async () => {
    const plugins = [...basePlugins(), plugin('chef', 'townsfolk')];
    const { engine } = makeEngine(plugins);

    const request = startRequest({
      script: {
        roles: ['washerwoman', 'librarian', 'investigator', 'chef', 'imp'],
        minPlayers: 5,
        maxPlayers: 5,
      },
      seats: [
        { seat: 1, role: 'washerwoman' },
        { seat: 2, role: 'librarian' },
        { seat: 3, role: 'investigator' },
        { seat: 4, role: 'chef' },
        { seat: 5, role: 'imp' },
      ],
    });

    await expect(engine.start(request)).rejects.toBeInstanceOf(SetupError);
    expect(() => engine.state).toThrow(GameEngineError);
    await expect(engine.dispatch({ type: 'enterDay', actor: storyteller })).rejects.toThrow(
      'game has not started',
    );
  });

  it('rejects a second start', async () => {
    const { engine } = makeEngine();
    await engine.start(startRequest());
    await expect(engine.start(startRequest())).rejects.toThrow('game has already started');
  });

  it('deals identities through onSetup in seat order before the first night', async () => {
    const order: string[] = [];
    let dealt: ReadonlyMap<number, PlayerKnownIdentity> | undefined;
    const plugins = basePlugins();
    plugins[0] = plugin(
      'washerwoman',
      'townsfolk',
      {
        onSetup: async () => {
          order.push('setup:1');
          return { role: 'librarian', alignment: 'good' };
        },
        onFirstNight: async () => {
          order.push(dealt ? 'night:dealt' : 'night:undealt');
        },
      },
      { firstNightOrder: 1 },
    );
    plugins[4] = plugin(
      'imp',
      'demon',
      {
        onSetup: async () => {
          order.push('setup:5');
          return { role: 'imp', alignment: 'evil' };
        },
        onFirstNight: async () => {
          order.push('night:5');
        },
      },
      { firstNightOrder: 2 },
    );
    const registry = makeRegistry(plugins);
    const engine = createGameEngine({
      registry,
      gateway: createDecisionGateway(),
      random,
      onDealt: (identities) => {
        dealt = identities;
      },
    });

    await engine.start(startRequest());

    expect(order).toEqual(['setup:1', 'setup:5', 'night:dealt', 'night:5']);
    expect(dealt?.size).toBe(5);
    expect(dealt?.get(1)).toEqual({ role: 'librarian', alignment: 'good' });
    const own=projectGameView(engine.state,{kind:'player',seat:1}).journal;
    expect(own).toEqual(expect.arrayContaining([expect.objectContaining({event:{type:'information.received',recipientSeat:1,displayRole:'librarian',channel:'setup',actualMessage:{type:'identity',role:'librarian',alignment:'good'}}})]));
    expect(JSON.stringify(own)).not.toContain('washerwoman');
    expect(dealt?.get(2)).toEqual({ role: 'librarian', alignment: 'good' });
    expect(dealt?.get(4)).toEqual({ role: 'poisoner', alignment: 'evil' });
    expect(dealt?.get(5)).toEqual({ role: 'imp', alignment: 'evil' });
    // 认知身份不改变权威状态里的真实角色。
    expect(engine.state.players.map((entry) => entry.role)).toEqual([
      'washerwoman',
      'librarian',
      'investigator',
      'poisoner',
      'imp',
    ]);
  });

  it('passes per-seat setup choices into the plugin context and the setup snapshot', async () => {
    let seen: Readonly<Record<string, string>> | undefined;
    let dealt: ReadonlyMap<number, PlayerKnownIdentity> | undefined;
    const plugins = basePlugins();
    plugins[0] = {
      ...plugin('washerwoman', 'townsfolk', {
        onSetup: (ctx) => {
          seen = ctx.setup.choices;
          return { role: ctx.setup.choices.disguise!, alignment: 'good' };
        },
      }),
      setup: {
        requirements: [
          { id: 'disguise', kind: 'role', prompt: '选择伪装', candidates: () => ['librarian'] },
        ],
      },
    };
    const engine = createGameEngine({
      registry: makeRegistry(plugins),
      gateway: createDecisionGateway(),
      random,
      onDealt: (identities) => {
        dealt = identities;
      },
    });

    await engine.start(startRequest({
      setupChoices: new Map([[1, { disguise: 'librarian' }]]),
    }));

    expect(seen).toEqual({ disguise: 'librarian' });
    expect(engine.state.setup.setupChoices).toEqual(new Map([[1, { disguise: 'librarian' }]]));
    expect(dealt?.get(1)).toEqual({ role: 'librarian', alignment: 'good' });
    expect(JSON.stringify(projectGameView(engine.state, { kind: 'storyteller' })))
      .not.toContain('disguise');
  });

  it('rejects missing or out-of-range setup choices before creating state', async () => {
    const plugins = basePlugins();
    plugins[0] = {
      ...plugins[0]!,
      setup: {
        requirements: [
          { id: 'disguise', kind: 'role', prompt: '选择伪装', candidates: () => ['librarian'] },
        ],
      },
    };
    const engine = createGameEngine({
      registry: makeRegistry(plugins),
      gateway: createDecisionGateway(),
      random,
    });

    await expect(engine.start(startRequest({ setupChoices: new Map() })))
      .rejects.toBeInstanceOf(SetupError);
    await expect(engine.start(startRequest({
      setupChoices: new Map([[1, { disguise: 'imp' }]]),
    }))).rejects.toBeInstanceOf(SetupError);
    expect(() => engine.state).toThrow(GameEngineError);
    await expect(engine.dispatch({ type: 'enterDay', actor: storyteller }))
      .rejects.toThrow('game has not started');
  });

  it('fails the engine and closes the gateway when onSetup throws', async () => {
    let dealtCalled = false;
    const plugins = basePlugins();
    plugins[2] = plugin('investigator', 'townsfolk', {
      onSetup: async () => {
        throw new Error('deal exploded');
      },
    });
    const registry = makeRegistry(plugins);
    const gateway = createDecisionGateway();
    const engine = createGameEngine({
      registry,
      gateway,
      random,
      onDealt: () => {
        dealtCalled = true;
      },
    });

    await expect(engine.start(startRequest())).rejects.toThrow('deal exploded');
    expect(dealtCalled).toBe(false);
    expect(engine.state.journal.entries.filter(e=>e.event.type==='information.received')).toEqual([]);
    expect(gateway.closed).toBe(true);
    // 半截发牌同样只作诊断快照：状态可读，但命令与重开都被拒绝。
    expect(engine.state.phase).toBe('night');
    await expect(
      engine.dispatch({ type: 'enterDay', actor: storyteller }),
    ).rejects.toThrow('game start failed');
    await expect(engine.start(startRequest())).rejects.toThrow('cannot be reused');
  });

  it('refuses commands while the first night is still running', async () => {
    const plugins = basePlugins();
    let firstNightEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      firstNightEntered = resolve;
    });
    plugins[4] = plugin(
      'imp',
      'demon',
      {
        onFirstNight: async (ctx) => {
          firstNightEntered();
          await ctx.choose.player({ prompt: 'choose a seat', candidates: ctx.players });
        },
      },
      { firstNightOrder: 1 },
    );
    const { engine, gateway } = makeEngine(plugins);

    const starting = engine.start(startRequest());
    await entered;

    expect(engine.state.phase).toBe('night');
    await expect(
      engine.dispatch({ type: 'enterDay', actor: storyteller }),
    ).rejects.toThrow('game is still starting');

    const [decision] = gateway.pending();
    gateway.answer(decision!.id, [1]);
    await starting;

    await expect(
      engine.dispatch({ type: 'enterDay', actor: storyteller }),
    ).resolves.toMatchObject({ type: 'enterDay' });
  });

  it('fails the engine when the first night throws', async () => {
    const plugins = basePlugins();
    plugins[4] = plugin(
      'imp',
      'demon',
      {
        onFirstNight: async () => {
          throw new Error('first night exploded');
        },
      },
      { firstNightOrder: 1 },
    );
    const { engine, gateway } = makeEngine(plugins);

    await expect(engine.start(startRequest())).rejects.toThrow('first night exploded');

    // 半截首夜只作诊断快照：状态可读，但命令与重开都被拒绝。
    expect(engine.state.phase).toBe('night');
    expect(engine.state.dayNumber).toBe(0);
    expect(engine.state.status).toBe('running');
    expect(gateway.closed).toBe(true);
    await expect(
      engine.dispatch({ type: 'enterDay', actor: storyteller }),
    ).rejects.toThrow('game start failed');
    await expect(engine.start(startRequest())).rejects.toThrow('cannot be reused');
  });

  it('refuses to dispatch before start', async () => {
    const { engine } = makeEngine();
    expect(() => engine.state).toThrow('game has not started');
    await expect(
      engine.dispatch({ type: 'enterDay', actor: storyteller }),
    ).rejects.toThrow('game has not started');
  });

  it('runs enterDay, endDay and enterNight with checkpoints and log ranges', async () => {
    const { engine } = makeEngine();
    await engine.start(startRequest());

    const day = await engine.dispatch({ type: 'enterDay', actor: storyteller });
    expect(engine.state.phase).toBe('day');
    expect(engine.state.dayNumber).toBe(1);
    expect(day).toMatchObject({
      type: 'enterDay',
      ended: false,
      verdict: null,
      checkpoints: [{ trigger: 'dawn', deferred: false, verdict: null }],
    });
    expect(day.journalSeq).not.toBeNull();
    expect(day.journalSeq!.from).toBe(7);
    expect(day.journalSeq!.to).toBe(engine.state.journal.entries.length);

    const ended = await engine.dispatch({ type: 'endDay', actor: storyteller });
    expect(engine.state.phase).toBe('day');
    expect(ended).toMatchObject({
      type: 'endDay',
      ended: false,
      verdict: null,
      checkpoints: [{ trigger: 'dusk', deferred: false, verdict: null }],
    });
    expect(ended.journalSeq).toBeNull();

    const night = await engine.dispatch({ type: 'enterNight', actor: storyteller });
    expect(engine.state.phase).toBe('night');
    expect(engine.state.dayNumber).toBe(1);
    expect(night.checkpoints).toEqual([]);
    expect(engine.state.journal.entries.map((entry) => entry.event.type)).toEqual(['game.started',...Array(5).fill('information.received'),'phase.changed', 'phase.changed']);
  });

  it('maps nominate to the day module and returns the tally', async () => {
    const { engine, gateway } = makeEngine();
    await engine.start(startRequest());
    await engine.dispatch({ type: 'enterDay', actor: storyteller });

    const dispatched = engine.dispatch({
      type: 'nominate',
      actor: player(1),
      nominee: 2,
    });
    const pending = await waitFor(gateway, 5);
    expect(pending.every((decision) => decision.kind === 'vote')).toBe(true);
    for (const decision of pending) {
      gateway.answer(decision.id, 'inFavor');
    }

    const result = await dispatched;
    expect(result.type).toBe('nominate');
    expect(result.nomination).toMatchObject({
      nominator: 1,
      nominee: 2,
      votes: 5,
      threshold: 3,
      result: 'passed',
      tied: false,
    });
    expect(result.checkpoints).toEqual([]);
    expect(result.journalSeq).not.toBeNull();
    expect(engine.state.dayState.pendingExecution).toBe(2);

    const executed = await engine.dispatch({ type: 'execute', actor: storyteller });
    expect(executed.type).toBe('execute');
    expect(executed.checkpoints).toEqual([
      { trigger: 'execution', deferred: false, verdict: null },
    ]);
    expect(engine.state.phase).toBe('day');
    expect(engine.state.dayState.dayEnded).toBe(false);
    expect(engine.state.players.find((present) => present.seat === 2)!.alive).toBe(false);
    expect(engine.state.dayState.pendingExecution).toBeNull();
  });

  it('routes endNominations and publicClaim through the loop', async () => {
    const { engine } = makeEngine();
    await engine.start(startRequest());
    await engine.dispatch({ type: 'enterDay', actor: storyteller });

    const ended = await engine.dispatch({ type: 'endNominations', actor: storyteller });
    expect(ended).toMatchObject({ type: 'endNominations', ended: false, checkpoints: [] });
    expect(ended.journalSeq).toBeNull();

    const claim = await engine.dispatch({
      type: 'publicClaim',
      actor: player(1),
      claim: { type: 'statement', text: 'I am the washerwoman' },
    });
    expect(claim.checkpoints).toEqual([
      { trigger: 'publicClaim', deferred: false, verdict: null },
    ]);
    expect(claim.journalSeq).not.toBeNull();
    expect(engine.state.journal.entries.some((entry) => entry.event.type === 'public.claim')).toBe(true);
  });

  it('maps storytellerKill to the death pipeline', async () => {
    const { engine } = makeEngine();
    await engine.start(startRequest());

    const result = await engine.dispatch({
      type: 'storytellerKill',
      actor: storyteller,
      target: 1,
    });
    expect(engine.state.players[0]!.alive).toBe(false);
    expect(result.checkpoints).toEqual([{ trigger: 'death', deferred: false, verdict: null }]);
    expect(result.journalSeq).not.toBeNull();
  });

  it('forceEnd writes the verdict, closes the gateway and rejects later commands', async () => {
    const { engine, gateway } = makeEngine();
    await engine.start(startRequest());

    const result = await engine.dispatch({
      type: 'forceEnd',
      actor: storyteller,
      winner: 'evil',
      reason: 'storyteller calls it',
    });
    expect(result).toMatchObject({
      type: 'forceEnd',
      ended: true,
      verdict: { winner: 'evil', reason: 'storyteller calls it' },
      checkpoints: [],
      journalSeq: {from:7,to:7},
    });
    expect(engine.state.status).toBe('ended');
    expect(engine.state.verdict).toEqual({ winner: 'evil', reason: 'storyteller calls it' });
    expect(gateway.closed).toBe(true);

    await expect(
      engine.dispatch({ type: 'enterDay', actor: storyteller }),
    ).rejects.toBeInstanceOf(CommandError);
  });

  it('applies command-layer validation before touching the loop', async () => {
    const { engine } = makeEngine();
    await engine.start(startRequest());

    await expect(
      engine.dispatch({ type: 'enterDay', actor: player(1) } as unknown as Command),
    ).rejects.toThrow('can only be dispatched by the storyteller');
    await expect(
      engine.dispatch({ type: 'nominate', actor: player(1), nominee: 2 }),
    ).rejects.toThrow('can only be dispatched during daytime');
  });
});
