import { trustedContextFields } from './trusted-context-fields.js';
import { describe, expect, it } from 'vitest';
import { createDayBus } from '../src/day/day-bus.js';
import type { DayBus } from '../src/day/day-bus.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import { impair } from './effect-fixture.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks, PublicClaim } from '../src/plugin/hooks.js';
import type { ChooseContext, PluginContext } from '../src/plugin/plugin-context.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import type { NightControl } from '../src/night/night-control.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

/**
 * 白天总线测试夹具。上下文构建器产出最小 `PluginContext` 并记录构建顺序；
 * 需要在钩子里改生死真值的用例直接闭包 `state` 改 `Player.alive` ——
 * 总线的受众语义只关心记录读数，不走死亡管道。
 */

function plugin(id: string, hooks: Partial<CharacterHooks> = {}): CharacterPlugin {
  return { id, team: 'townsfolk', hooks: hooks as CharacterHooks };
}

interface DayHarness {
  readonly state: GameState;
  readonly bus: DayBus;
  /** 上下文构建顺序（座位号）。 */
  readonly built: number[];
}

function dayHarness(state: GameState, plugins: readonly CharacterPlugin[]): DayHarness {
  const registry = makeRegistry(plugins);
  const built: number[] = [];

  const buildContext = (player: Player): PluginContext => {
    built.push(player.seat);
    return {
      ...trustedContextFields(state, player, {}, registry),
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      night: {} as NightControl,
      setup: { choices: {}, initialOutsiderCount: 0 },
      kill: async () => {
        throw new Error('kill is not wired in the day test kit');
      },
      revive: async () => {},
      changeRole: async () => {},
    };
  };

  return { state, bus: createDayBus(state, { registry, buildContext }), built };
}

function nominate(nominator: number, nominee: number) {
  return {
    type: 'nomination' as const,
    nominator: { seat: nominator, alive: true },
    nominee: { seat: nominee, alive: true },
  };
}

describe('day bus', () => {
  it('records settled survival and vote threshold for accurate public logs', async () => {
    const state = testState('day', 1, [testPlayer(1)]);
    const { bus } = dayHarness(state, []);
    await bus.emit({ type: 'execution', player: { seat: 1, alive: true } }, {executionDied:false});
    await bus.emit({ type: 'voteResult', nominator: { seat: 1, alive: true }, nominee: { seat: 1, alive: true }, ballots: [], votes: 0, threshold: 1, result: 'rejected', tied: false, invalidated: false });
    expect(state.journal.entries[0]?.event).toMatchObject({ seat: 1, died: false });
    expect(state.journal.entries[1]?.event).toMatchObject({ threshold: 1 });
  });
  it('dispatches a nomination in seat order with per-owner contexts', async () => {
    const seen: Array<{ seat: number; role: string; event: unknown }> = [];
    const chaste = plugin('chaste', {
      onNomination: async (ctx, event) => {
        seen.push({ seat: ctx.self.seat, role: ctx.self.role, event });
      },
    });
    const fearmonger = plugin('fearmonger', {
      onNomination: async (ctx, event) => {
        seen.push({ seat: ctx.self.seat, role: ctx.self.role, event });
      },
    });
    const state = testState('day', 1, [
      // 注册表里没有 washerwoman：查无此角色，直接跳过，也不为它建上下文。
      testPlayer(1),
      testPlayer(2, { role: 'chaste' }),
      testPlayer(3, { role: 'fearmonger' }),
    ]);
    const { bus, built } = dayHarness(state, [chaste, fearmonger]);

    const event = nominate(1, 3);
    await bus.emit(event);

    expect(seen).toEqual([
      { seat: 2, role: 'chaste', event },
      { seat: 3, role: 'fearmonger', event },
    ]);
    // 座位 1 没有匹配钩子；每个成员每次分发各建一次上下文。
    expect(built).toEqual([2, 3]);

    await bus.emit(event);
    expect(built).toEqual([2, 3, 2, 3]);
  });

  it('passes a public claim through and writes its public log entry', async () => {
    const received: PublicClaim[] = [];
    const cultLeader = plugin('cult-leader', {
      onPublicClaim: async (_ctx, event) => {
        received.push(event.claim);
      },
    });
    const state = testState('day', 2, [testPlayer(1, { role: 'cult-leader' })]);
    const { bus } = dayHarness(state, [cultLeader]);

    const claim: PublicClaim = {
      type: 'roleGuess',
      guesses: [{ target: { seat: 2, alive: true }, role: 'imp' }],
    };
    await bus.emit({ type: 'publicClaim', player: { seat: 1, alive: true }, claim });

    expect(received).toEqual([claim]);
    expect(state.journal.entries).toMatchObject([{seq:1,day:2,phase:'day',audience:{kind:'public'},event:{type:'public.claim',seat:1,claim:{type:'roleGuess',guesses:[{target:{seat:2},role:'imp'}]}}}]);
  });

  it('writes public entries for nominations and executions without settling the death', async () => {
    const state = testState('day', 3, [testPlayer(1, { role: 'chaste' })]);
    const { bus } = dayHarness(state, [plugin('chaste', { onNomination: async () => {} })]);

    await bus.emit(nominate(2, 1));
    await bus.emit({ type: 'execution', player: { seat: 1, alive: true } }, {executionDied:false});

    expect(state.journal.entries.map((entry) => [entry.event.type, entry.event])).toEqual([
      ['nomination.made', { type:'nomination.made', nominator: 2, nominee: 1 }],
      ['execution.resolved', { type:'execution.resolved',seat: 1,died:false }],
    ]);
    // 总线只分发、不裁断：处决结算是命令层的事，这里没人死。
    expect(state.players[0]!.alive).toBe(true);
  });

  it('dispatches dawn and dusk to the living, plus dead roles that act while dead, without log entries', async () => {
    const seen: Array<{ hook: string; seat: number; alive: boolean; event: unknown }> = [];
    const listen = (hook: string) => async (ctx: PluginContext, event: unknown) => {
      seen.push({ hook, seat: ctx.self.seat, alive: ctx.self.alive, event });
    };
    const earlyBird = plugin('early-bird', { onDawn: listen('dawn'), onDusk: listen('dusk') });
    const nightOwl = { ...plugin('night-owl', { onDawn: listen('dawn'), onDusk: listen('dusk') }), actsWhileDead: true };
    const state = testState('day', 2, [
      testPlayer(1, { role: 'early-bird' }),
      testPlayer(2, { role: 'early-bird', alive: false }),
      testPlayer(3, { role: 'night-owl', alive: false }),
    ]);
    const { bus } = dayHarness(state, [earlyBird, nightOwl]);

    await bus.emit({ type: 'dawn' });
    await bus.emit({ type: 'dusk' });

    expect(seen).toEqual([
      { hook: 'dawn', seat: 1, alive: true, event: { type: 'dawn' } },
      { hook: 'dawn', seat: 3, alive: false, event: { type: 'dawn' } },
      { hook: 'dusk', seat: 1, alive: true, event: { type: 'dusk' } },
      { hook: 'dusk', seat: 3, alive: false, event: { type: 'dusk' } },
    ]);
    // 昼夜切换不落条目：那是阶段状态机（game-loop）的记录点。
    expect(state.journal.entries).toEqual([]);
  });

  it('delivers public claims to dead roles that act while dead, but not to other dead players', async () => {
    const heard: number[] = [];
    const listener = plugin('listener', {
      onPublicClaim: async (ctx) => {
        heard.push(ctx.self.seat);
      },
    });
    const moonchild = { ...plugin('moonchild', { onPublicClaim: listener.hooks.onPublicClaim }), actsWhileDead: true };
    const state = testState('day', 2, [
      testPlayer(1, { role: 'listener' }),
      testPlayer(2, { role: 'moonchild', alive: false }),
      testPlayer(3, { role: 'listener', alive: false }),
    ]);
    const { bus } = dayHarness(state, [listener, moonchild]);

    await bus.emit({ type: 'publicClaim', player: { seat: 2, alive: false }, claim: { type: 'moonchild', target: 1, intentId: 'public-choice' } });

    expect(heard).toEqual([1, 2]);
  });

  it('snapshots the audience: a member killed mid-dispatch still hears the event', async () => {
    const state = testState('day', 1, [
      testPlayer(2, { role: 'killer' }),
      testPlayer(3, { role: 'bystander' }),
      testPlayer(4, { role: 'bystander' }),
    ]);
    const heard: Array<{ seat: number; alive: boolean }> = [];
    const killer = plugin('killer', {
      onNomination: async () => {
        // 直接改生死真值：总线受众语义只关心记录读数，不走死亡管道。
        const victim = state.players.find((p) => p.seat === 4);
        if (victim) victim.alive = false;
      },
    });
    const bystander = plugin('bystander', {
      onNomination: async (ctx) => {
        heard.push({ seat: ctx.self.seat, alive: ctx.self.alive });
      },
    });
    const { bus } = dayHarness(state, [killer, bystander]);

    await bus.emit(nominate(1, 2));

    // 座位 4 在分发开始时还活着 —— 收到事件，上下文照实读出 alive: false。
    expect(heard).toEqual([
      { seat: 3, alive: true },
      { seat: 4, alive: false },
    ]);
  });

  it('does not consult players who were dead before the dispatch', async () => {
    const heard: number[] = [];
    const ghost = plugin('ghost', {
      onNomination: async (ctx) => {
        heard.push(ctx.self.seat);
      },
    });
    const state = testState('day', 1, [testPlayer(1, { role: 'ghost', alive: false })]);
    const { bus } = dayHarness(state, [ghost]);

    await bus.emit(nominate(2, 1));

    expect(heard).toEqual([]);
  });

  it('returns an immediate execution and stops consulting later members', async () => {
    const heard: number[] = [];
    const virgin = plugin('virgin', {
      onNomination: async (ctx, event) =>
        event.nominee.seat === ctx.self.seat
          ? { immediateExecution: event.nominator }
          : undefined,
    });
    const watcher = plugin('watcher', {
      onNomination: async (ctx) => {
        heard.push(ctx.self.seat);
      },
    });
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2, { role: 'virgin' }),
      testPlayer(3, { role: 'watcher' }),
    ]);
    const { bus } = dayHarness(state, [virgin, watcher]);

    const result = await bus.emit(nominate(1, 2));

    expect(result).toEqual({ immediateExecution: { seat: 1, alive: true } });
    // 中断之后不再询问后续座位；提名条目仍然先落账。
    expect(heard).toEqual([]);
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual(['nomination.made']);
  });

  it('trusts an immediate execution from an impaired owner without host suppression', async () => {
    const heard: number[] = [];
    const virgin = plugin('virgin', {
      onNomination: async (_ctx, event) => ({ immediateExecution: event.nominator }),
    });
    const watcher = plugin('watcher', {
      onNomination: async (ctx) => {
        heard.push(ctx.self.seat);
      },
    });
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2, { role: 'virgin' }),
      testPlayer(3, { role: 'watcher' }),
    ]);
    impair(state.players[1]!, 'poisoned');
    const { bus } = dayHarness(state, [virgin, watcher]);

    const result = await bus.emit(nominate(1, 2));

    // 醉毒判断属于可信角色；宿主忠实执行其请求并结束分发。
    expect(result).toEqual({ immediateExecution: { seat: 1, alive: true } });
    expect(heard).toEqual([]);
  });

  it('propagates hook errors and stops consulting later members', async () => {
    const heard: number[] = [];
    const furious = plugin('furious', {
      onNomination: async () => {
        throw new Error('boom');
      },
    });
    const calm = plugin('calm', {
      onNomination: async (ctx) => {
        heard.push(ctx.self.seat);
      },
    });
    const state = testState('day', 1, [
      testPlayer(1, { role: 'furious' }),
      testPlayer(2, { role: 'calm' }),
    ]);
    const { bus } = dayHarness(state, [furious, calm]);

    await expect(bus.emit(nominate(2, 1))).rejects.toThrow('boom');
    expect(heard).toEqual([]);
  });
});
