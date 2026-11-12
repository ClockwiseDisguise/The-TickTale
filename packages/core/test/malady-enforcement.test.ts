import { describe, expect, it } from 'vitest';
import { createDayBus } from '../src/day/day-bus.js';
import { createDeathResolver } from '../src/death/death-resolver.js';
import type { AbilityRef } from '../src/death/death-intent.js';
import type { DeathOutcome } from '../src/death/death-outcome.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import { applyMalady } from '../src/domain/status.js';
import type { NightContext } from '../src/night/night-context.js';
import { runNight } from '../src/night/night-pipeline.js';
import type { NightContextRequest } from '../src/night/night-pipeline.js';
import type { QueryContext } from '../src/perception/query-context.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ChooseContext, LearnQuery, PluginContext } from '../src/plugin/plugin-context.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import { createStatusResolver } from '../src/status/status-resolver.js';
import { createStubStoryteller } from '../src/testing/stub-storyteller.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

/**
 * 唯一标准（Architecture.md §7）的端到端测试：醉/毒的拥有者照常做能力
 * 选择，但能力不生效——信息出口被说书人编的假话替换，改状态的效果与夜间
 * 遥控静默失效；不需要询问玩家的判词能力（passive / onStatusQuery）根本
 * 不被执行。
 *
 * 这些用例全部用 core 的公开运行时（runNight / createDayBus /
 * createDeathResolver / createStatusResolver），断言的是"接线之后"的行为，
 * 不手动词调用 applyStatusModifiers。
 */

function malady(player: Player, applierAlignment: 'good' | 'evil' = 'evil'): Player {
  applyMalady(player, { applierSeat: 99, applierAlignment });
  return player;
}

function silentNightControl(): PluginContext['night'] {
  return {
    insert: () => {},
    suppress: () => {},
    awaken: () => {},
  };
}

/** 最小的 sober 上下文：只用来验证"不该被调用"或让真实钩子跑起来。 */
function plainContext(player: Player, overrides: Partial<PluginContext> = {}): PluginContext {
  const context: PluginContext = {
    self: {
      seat: player.seat,
      alive: player.alive,
      role: player.role,
      team: 'townsfolk',
      alignment: player.alignment,
    },
    players: [{ seat: player.seat, alive: player.alive }],
    query: {} as QueryContext,
    storyteller: {} as Storyteller,
    random: {} as RandomSource,
    state: {},
    setup: { choices: {} },
    choose: {} as ChooseContext,
    night: silentNightControl(),
    tell: async () => {},
    learn: async () => {},
    log: async () => {},
    kill: async () => {
      throw new Error('kill is not wired in this fixture');
    },
    revive: async () => {},
    changeRole: async () => {},
    applyMalady: async () => {
      throw new Error('applyMalady is not wired in this fixture');
    },
    releaseMalady: async () => {},
    purify: async () => {},
  };
  return { ...context, ...overrides };
}

interface NightRecords {
  readonly choices: number[];
  readonly learns: LearnQuery[];
  readonly innerKills: number[];
}

/** 夜晚构建器：把内层动词记在案，便于证明修饰层有没有拦住。 */
function nightBuilder(
  state: GameState,
  storyteller: Storyteller,
  records: NightRecords,
) {
  return (request: NightContextRequest): NightContext => {
    const { owner, role, nightNumber, night } = request;
    return {
      ...plainContext(owner),
      self: {
        seat: owner.seat,
        alive: owner.alive,
        role,
        team: 'townsfolk',
        alignment: owner.alignment,
      },
      players: state.players.map((player) => ({ seat: player.seat, alive: player.alive })),
      storyteller,
      night,
      nightNumber,
      choose: {
        player: async ({ candidates }: { candidates: readonly { seat: number }[] }) => {
          records.choices.push(owner.seat);
          return candidates[0]!;
        },
      } as unknown as ChooseContext,
      tell: async () => {},
      learn: async (info) => {
        records.learns.push(info);
      },
      kill: async (target) => {
        records.innerKills.push(target.seat);
        return {
          actuallyDied: [{ seat: target.seat, alive: false }],
          preventedBy: [],
          chainTriggered: [],
        };
      },
    };
  };
}

describe('malady enforcement: night action', () => {
  const informant: CharacterPlugin = {
    id: 'informant',
    team: 'townsfolk',
    order: 10,
    hooks: {
      onNight: async (ctx) => {
        const target = await ctx.choose.player({ prompt: '选一个人', candidates: ctx.players });
        await ctx.learn({ type: 'truth', about: target.seat });
        await ctx.kill(target);
        // 顺手压掉别人的行动；醉着时这一下也不能算数。
        ctx.night.suppress({ seat: 2, alive: true });
      },
    },
  };

  function buildState(): GameState {
    return testState('night', 1, [
      testPlayer(1, { role: 'informant' }),
      testPlayer(2, { role: 'other' }),
    ]);
  }

  function otherRole(acted: number[]): CharacterPlugin {
    return {
      id: 'other',
      team: 'townsfolk',
      order: 20,
      hooks: {
        onNight: async () => {
          acted.push(2);
        },
      },
    };
  }

  it('keeps the choice, fakes the info, and silences kill + suppress', async () => {
    const state = buildState();
    malady(state.players[0]!);
    const acted: number[] = [];
    const records: NightRecords = { choices: [], learns: [], innerKills: [] };
    const storyteller = createStubStoryteller({ lies: [{ type: 'lie', about: 1 }] });

    await runNight(state, {
      registry: makeRegistry([informant, otherRole(acted)]),
      buildContext: nightBuilder(state, storyteller, records),
    });

    // 选择照常发生，玩家不会察觉。
    expect(records.choices).toEqual([1]);
    // 真信息只作参照，送到玩家手上的是说书人的假话。
    expect(storyteller.lieRequests).toEqual([
      { seat: 1, truth: { type: 'truth', about: 1 } },
    ]);
    expect(records.learns).toEqual([{ type: 'lie', about: 1 }]);
    // 击杀没有进入真实管道。
    expect(records.innerKills).toEqual([]);
    // 夜间遥控被吞：排在后面的角色照常行动。
    expect(acted).toEqual([2]);
  });

  it('exercises the real verbs when the owner is sober', async () => {
    const state = buildState();
    const acted: number[] = [];
    const records: NightRecords = { choices: [], learns: [], innerKills: [] };
    const storyteller = createStubStoryteller();

    await runNight(state, {
      registry: makeRegistry([informant, otherRole(acted)]),
      buildContext: nightBuilder(state, storyteller, records),
    });

    expect(records.choices).toEqual([1]);
    expect(storyteller.lieRequests).toEqual([]);
    expect(records.learns).toEqual([{ type: 'truth', about: 1 }]);
    expect(records.innerKills).toEqual([1]);
    expect(acted).toEqual([]);
  });

  it('mirrors the real pipeline when the kill target is already dead', async () => {
    const outcomes: DeathOutcome[] = [];
    const killer: CharacterPlugin = {
      id: 'killer',
      team: 'townsfolk',
      order: 10,
      hooks: {
        onNight: async (ctx) => {
          // 过期的 ref 报活着：权威生死由 ctx.players 决定。
          outcomes.push(await ctx.kill({ seat: 2, alive: true }));
        },
      },
    };
    const state = testState('night', 1, [
      testPlayer(1, { role: 'killer' }),
      testPlayer(2, { role: 'other', alive: false }),
    ]);
    malady(state.players[0]!);
    const records: NightRecords = { choices: [], learns: [], innerKills: [] };

    await runNight(state, {
      registry: makeRegistry([killer]),
      buildContext: nightBuilder(state, createStubStoryteller(), records),
    });

    // 已死者不能凭空再死一次：假反馈与真管道的空操作一致。
    expect(outcomes).toEqual([{ actuallyDied: [], preventedBy: [], chainTriggered: [] }]);
    expect(records.innerKills).toEqual([]);
    expect(state.players[1]!.alive).toBe(false);
  });
});

describe('malady enforcement: silent abilities are not consulted', () => {
  it('skips the death-immunity passive of an impaired player', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'soldier' })]);
    malady(state.players[0]!);
    const soldier: CharacterPlugin = {
      id: 'soldier',
      team: 'townsfolk',
      hooks: { passive: { deathImmunity: () => true } },
    };
    const resolver = createDeathResolver(state, {
      registry: makeRegistry([soldier]),
      buildContext: () => {
        throw new Error('an impaired passive must not be asked');
      },
    });

    const outcome = await resolver.submit({
      target: { seat: 1, alive: true },
      source: 'test' as AbilityRef,
      sourceSeat: null,
      tags: ['demon-ability'],
    });

    expect(outcome.actuallyDied).toEqual([{ seat: 1, alive: false }]);
    expect(outcome.preventedBy).toEqual([]);
  });

  it('honors the same passive when the player is sober', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'soldier' })]);
    const soldier: CharacterPlugin = {
      id: 'soldier',
      team: 'townsfolk',
      hooks: { passive: { deathImmunity: () => true } },
    };
    const resolver = createDeathResolver(state, {
      registry: makeRegistry([soldier]),
      buildContext: (player) => plainContext(player),
    });

    const outcome = await resolver.submit({
      target: { seat: 1, alive: true },
      source: 'test' as AbilityRef,
      sourceSeat: null,
      tags: ['demon-ability'],
    });

    expect(outcome.actuallyDied).toEqual([]);
    expect(outcome.preventedBy).toHaveLength(1);
  });

  it('never asks the will-death hook of an impaired player', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'mayor' })]);
    malady(state.players[0]!);
    const mayor: CharacterPlugin = {
      id: 'mayor',
      team: 'townsfolk',
      hooks: { onWillDeath: () => true },
    };
    const resolver = createDeathResolver(state, {
      registry: makeRegistry([mayor]),
      buildContext: () => {
        throw new Error('an impaired will-death hook must not be asked');
      },
    });

    const outcome = await resolver.submit({
      target: { seat: 1, alive: true },
      source: 'test' as AbilityRef,
      sourceSeat: null,
      tags: ['demon-ability'],
    });

    expect(outcome.actuallyDied).toEqual([{ seat: 1, alive: false }]);
    expect(outcome.preventedBy).toEqual([]);
  });

  it('returns the truth instead of running a status responder on an impaired player', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'zombuul', alive: false })]);
    malady(state.players[0]!, 'good');
    const zombuul: CharacterPlugin = {
      id: 'zombuul',
      team: 'demon',
      hooks: {
        onStatusQuery: (_ctx, { truth }) => ({ ...truth, alive: true }),
      },
    };
    const status = createStatusResolver(state, {
      registry: makeRegistry([zombuul]),
      buildContext: () => {
        throw new Error('an impaired responder must not be consulted');
      },
    });

    expect(await status({ seat: 1, alive: false })).toEqual({
      alive: false,
      drunk: true,
      poisoned: false,
    });
  });

  it('lets the same responder lie when the player is sober', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'zombuul', alive: false })]);
    const zombuul: CharacterPlugin = {
      id: 'zombuul',
      team: 'demon',
      hooks: {
        onStatusQuery: (_ctx, { truth }) => ({ ...truth, alive: true }),
      },
    };
    const status = createStatusResolver(state, {
      registry: makeRegistry([zombuul]),
      buildContext: (player) => plainContext(player),
    });

    expect(await status({ seat: 1, alive: false })).toEqual({
      alive: true,
      drunk: false,
      poisoned: false,
    });
  });
});

describe('malady enforcement: day and death hooks are wrapped', () => {
  it('silences a day hook effect of an impaired player', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'chaste' }),
      testPlayer(2),
    ]);
    malady(state.players[0]!);
    const kills: number[] = [];
    const chaste: CharacterPlugin = {
      id: 'chaste',
      team: 'townsfolk',
      hooks: {
        onNomination: async (ctx, event) => {
          await ctx.kill(event.nominator);
        },
      },
    };
    const bus = createDayBus(state, {
      registry: makeRegistry([chaste]),
      buildContext: (player) =>
        plainContext(player, {
          players: state.players.map((p) => ({ seat: p.seat, alive: p.alive })),
          kill: async (target) => {
            kills.push(target.seat);
            return { actuallyDied: [], preventedBy: [], chainTriggered: [] };
          },
        }),
    });

    await bus.emit({
      type: 'nomination',
      nominator: { seat: 2, alive: true },
      nominee: { seat: 1, alive: true },
    });

    expect(kills).toEqual([]);
  });

  it('replaces the info an impaired death trigger learns', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'ravenkeeper' })]);
    malady(state.players[0]!);
    const learns: LearnQuery[] = [];
    const storyteller = createStubStoryteller({ lies: [{ type: 'raven', role: 'mayor' }] });
    const ravenkeeper: CharacterPlugin = {
      id: 'ravenkeeper',
      team: 'townsfolk',
      hooks: {
        onDeath: async (ctx) => {
          await ctx.learn({ type: 'raven', role: 'soldier' });
        },
      },
    };
    const resolver = createDeathResolver(state, {
      registry: makeRegistry([ravenkeeper]),
      buildContext: (player) =>
        plainContext(player, {
          storyteller,
          tell: async () => {},
          learn: async (info) => {
            learns.push(info);
          },
        }),
    });

    await resolver.submit({
      target: { seat: 1, alive: true },
      source: 'test' as AbilityRef,
      sourceSeat: null,
      tags: ['demon-ability'],
    });

    expect(storyteller.lieRequests).toEqual([
      { seat: 1, truth: { type: 'raven', role: 'soldier' } },
    ]);
    expect(learns).toEqual([{ type: 'raven', role: 'mayor' }]);
  });
});
