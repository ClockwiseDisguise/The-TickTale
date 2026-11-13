import { impair } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { runNight } from '../src/night/night-pipeline.js';
import { NightScheduleError } from '../src/night/night-scheduler.js';
import type { NightContext } from '../src/night/night-context.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { NightAction, NightSchedulePlanner } from '../src/plugin/hooks.js';
import { nightHarness, testPlayer, testState } from './night-test-kit.js';

function pluginWith(
  id: string,
  spec: { firstNightOrder?: number; order?: number; actsWhileDead?: boolean },
  hooks: {
    onFirstNight?: NightAction;
    onNight?: NightAction;
    onNightSchedule?: NightSchedulePlanner;
  } = {},
): CharacterPlugin {
  return {
    id,
    team: 'townsfolk',
    ...(spec.firstNightOrder !== undefined ? { firstNightOrder: spec.firstNightOrder } : {}),
    ...(spec.order !== undefined ? { order: spec.order } : {}),
    ...(spec.actsWhileDead !== undefined ? { actsWhileDead: spec.actsWhileDead } : {}),
    hooks,
  };
}

function recorder(id: string, hook: 'onFirstNight' | 'onNight', calls: string[]): NightAction {
  return async () => {
    calls.push(`${id}:${hook}`);
  };
}

function firstNightGame() {
  return testState('night', 0, [
    testPlayer(1, { role: 'snake-charmer' }),
    testPlayer(2, { role: 'imp', alignment: 'evil' }),
  ]);
}

describe('runNight', () => {
  it('runs every slotted player in order, dispatching the first-night hook', async () => {
    const calls: string[] = [];
    const game = firstNightGame();
    const harness = nightHarness(game, [
      pluginWith('imp', { firstNightOrder: 66 }, { onFirstNight: recorder('imp', 'onFirstNight', calls) }),
      pluginWith(
        'snake-charmer',
        { firstNightOrder: 32 },
        { onFirstNight: recorder('snake-charmer', 'onFirstNight', calls) },
      ),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['snake-charmer:onFirstNight', 'imp:onFirstNight']);
  });

  it('dispatches the regular-night hook and derives nightNumber from the clock', async () => {
    const calls: string[] = [];
    const game = testState('night', 1, [
      testPlayer(1, { role: 'snake-charmer' }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('imp', { order: 66 }, { onNight: recorder('imp', 'onNight', calls) }),
      pluginWith(
        'snake-charmer',
        { order: 32 },
        { onNight: recorder('snake-charmer', 'onNight', calls) },
      ),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['snake-charmer:onNight', 'imp:onNight']);
    expect(harness.requests.map((request) => request.nightNumber)).toEqual([2, 2]);
  });

  it('hands each action a context scoped to its own identity', async () => {
    const seen: Array<[number, string, number]> = [];
    const game = firstNightGame();
    const harness = nightHarness(game, [
      pluginWith('imp', { firstNightOrder: 66 }, {
        onFirstNight: async (ctx: NightContext) => {
          seen.push([ctx.self.seat, ctx.self.role, ctx.nightNumber]);
        },
      }),
      pluginWith('snake-charmer', { firstNightOrder: 32 }),
    ]);

    await runNight(game, harness);

    expect(seen).toEqual([[2, 'imp', 1]]);
    // 构建器看到的是真实记录，以及条目自己的角色。
    expect(harness.requests[0]?.owner.role).toBe('imp');
    expect(harness.requests[0]?.role).toBe('imp');
  });

  it('runs inserted actions at their slot, with the inserting plugin’s identity', async () => {
    const calls: string[] = [];
    const game = firstNightGame();
    const harness = nightHarness(game, [
      pluginWith('imp', { firstNightOrder: 66 }, {
        onFirstNight: recorder('imp', 'onFirstNight', calls),
      }),
      pluginWith('snake-charmer', { firstNightOrder: 32 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('snake-charmer:onFirstNight');
          // 借能力来用（Architecture.md §4）：这个 ping 必须排在时段 57 跑，
          // 但又绝不能把别人的身份带出来。
          await ctx.night.insert(async (nightCtx) => {
            calls.push(`borrowed:${nightCtx.self.role}:${nightCtx.self.seat}`);
          }, { order: 57 });
        },
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual([
      'snake-charmer:onFirstNight',
      'borrowed:snake-charmer:1',
      'imp:onFirstNight',
    ]);
  });

  it('lets an action suppress a later player’s own role action', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'exorcist' }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('imp', { firstNightOrder: 66 }, {
        onFirstNight: recorder('imp', 'onFirstNight', calls),
      }),
      pluginWith('exorcist', { firstNightOrder: 31 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('exorcist:onFirstNight');
          ctx.night.suppress({ seat: 2, alive: true });
        },
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['exorcist:onFirstNight']);
  });

  it('keeps an explicitly inserted action even after its owner is suppressed', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'early-inserter' }),
      testPlayer(2, { role: 'suppressor' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('early-inserter', { firstNightOrder: 10 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('early-inserter:onFirstNight');
          await ctx.night.insert(
            recorder('early-inserter:inserted', 'onFirstNight', calls),
            { order: 50 },
          );
        },
      }),
      pluginWith('suppressor', { firstNightOrder: 20 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('suppressor:onFirstNight');
          // 座位 1 自己的条目早就跑完了，这一下什么也删不掉。
          ctx.night.suppress({ seat: 1, alive: true });
        },
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual([
      'early-inserter:onFirstNight',
      'suppressor:onFirstNight',
      'early-inserter:inserted:onFirstNight',
    ]);
  });

  it('runs an action inserted into the slot that is currently executing', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'a' }),
      testPlayer(2, { role: 'b' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('a', { firstNightOrder: 10 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('a:onFirstNight');
          await ctx.night.insert(recorder('a:inserted', 'onFirstNight', calls), { order: 10 });
        },
      }),
      pluginWith('b', { firstNightOrder: 20 }, {
        onFirstNight: recorder('b', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['a:onFirstNight', 'a:inserted:onFirstNight', 'b:onFirstNight']);
  });

  it('propagates a rejected insert into a passed slot and stops the night', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'early' }),
      testPlayer(2, { role: 'later' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('early', { firstNightOrder: 10 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('early:onFirstNight');
          await ctx.night.insert(async () => {}, { order: 5 });
        },
      }),
      pluginWith('later', { firstNightOrder: 20 }, {
        onFirstNight: recorder('later', 'onFirstNight', calls),
      }),
    ]);

    await expect(runNight(game, harness)).rejects.toBeInstanceOf(NightScheduleError);
    expect(calls).toEqual(['early:onFirstNight']);
  });

  it('skips a player killed before their slot', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'killer' }),
      testPlayer(2, { role: 'victim' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('killer', { firstNightOrder: 10 }, {
        onFirstNight: async () => {
          calls.push('killer:onFirstNight');
          game.players[1]!.alive = false;
        },
      }),
      pluginWith('victim', { firstNightOrder: 20 }, {
        onFirstNight: recorder('victim', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['killer:onFirstNight']);
    expect(harness.requests.map((request) => request.owner.seat)).toEqual([1]);
  });

  it('keeps running a killed player whose role declares actsWhileDead', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'killer' }),
      testPlayer(2, { role: 'revenant' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('killer', { firstNightOrder: 10 }, {
        onFirstNight: async () => {
          calls.push('killer:onFirstNight');
          game.players[1]!.alive = false;
        },
      }),
      pluginWith('revenant', { firstNightOrder: 20, actsWhileDead: true }, {
        onFirstNight: recorder('revenant', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['killer:onFirstNight', 'revenant:onFirstNight']);
    expect(harness.requests.map((request) => request.owner.alive)).toEqual([true, false]);
  });

  it('does not run a player who is already dead without actsWhileDead', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'deceased', alive: false }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('deceased', { firstNightOrder: 10 }, {
        onFirstNight: recorder('deceased', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual([]);
    expect(harness.requests).toEqual([]);
  });

  it('runs a player who is already dead when the role declares actsWhileDead', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'revenant', alive: false }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('revenant', { firstNightOrder: 10, actsWhileDead: true }, {
        onFirstNight: recorder('revenant', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['revenant:onFirstNight']);
    expect(harness.requests[0]?.owner.alive).toBe(false);
  });

  it('drops an inserted action when its owner dies before the slot', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'inserter' }),
      testPlayer(2, { role: 'killer' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('inserter', { firstNightOrder: 10 }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('inserter:onFirstNight');
          await ctx.night.insert(
            recorder('inserter:inserted', 'onFirstNight', calls),
            { order: 50 },
          );
        },
      }),
      pluginWith('killer', { firstNightOrder: 20 }, {
        onFirstNight: async () => {
          calls.push('killer:onFirstNight');
          game.players[0]!.alive = false;
        },
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['inserter:onFirstNight', 'killer:onFirstNight']);
  });

  it('keeps an inserted action when its owner’s role declares actsWhileDead', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'inserter' }),
      testPlayer(2, { role: 'killer' }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('inserter', { firstNightOrder: 10, actsWhileDead: true }, {
        onFirstNight: async (ctx: NightContext) => {
          calls.push('inserter:onFirstNight');
          await ctx.night.insert(
            recorder('inserter:inserted', 'onFirstNight', calls),
            { order: 50 },
          );
        },
      }),
      pluginWith('killer', { firstNightOrder: 20 }, {
        onFirstNight: async () => {
          calls.push('killer:onFirstNight');
          game.players[0]!.alive = false;
        },
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual([
      'inserter:onFirstNight',
      'killer:onFirstNight',
      'inserter:inserted:onFirstNight',
    ]);
  });

  it('inserts planned actions before the loop, under the planner’s identity', async () => {
    const calls: string[] = [];
    const views: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'drunk' }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
    ]);
    const harness = nightHarness(game, [
      // 排期者自己没有时段：唯一的行动来自排期钩子。
      pluginWith('drunk', {}, {
        onNightSchedule: (view) => {
          views.push(`${view.self.role}:${view.self.seat}:${view.nightNumber}:${view.players.length}`);
          return [{
            order: 10,
            action: async (ctx: NightContext) => {
              calls.push(`planned:${ctx.self.role}:${ctx.self.seat}`);
            },
          }];
        },
      }),
      pluginWith('imp', { firstNightOrder: 66 }, {
        onFirstNight: recorder('imp', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(views).toEqual(['drunk:1:1:2']);
    expect(calls).toEqual(['planned:drunk:1', 'imp:onFirstNight']);
  });

  it('gives an impaired planner’s inserted action the real scheduler', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'drunk' }),
      testPlayer(2, { role: 'imp', alignment: 'evil' }),
    ]);
    impair(game.players[0]!, 'drunk');
    const harness = nightHarness(game, [
      pluginWith('drunk', {}, {
        onNightSchedule: () => [{
          order: 10,
          action: async (ctx: NightContext) => {
            calls.push('planned:ran');
            // Trusted character code owns impairment; the host preserves real operations.
            await ctx.night.insert(async () => {
              calls.push('planned:child');
            }, { order: 50 });
          },
        }],
      }),
      pluginWith('imp', { firstNightOrder: 66 }, {
        onFirstNight: recorder('imp', 'onFirstNight', calls),
      }),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['planned:ran', 'planned:child', 'imp:onFirstNight']);
  });

  it('lets trusted own-wake code read impairment and perform a real revival', async () => {
    const seen: boolean[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'trusted' }),
      testPlayer(2, { role: 'revived', alive: false }),
    ]);
    impair(game.players[0]!, 'drunk');
    const harness = nightHarness(game, [
      pluginWith('trusted', { firstNightOrder: 10 }, {
        onFirstNight: async ctx => {
          seen.push(ctx.self.status.drunk);
          await ctx.revive({ seat: 2, alive: false });
        },
      }),
      pluginWith('revived', { firstNightOrder: 20 }, {
        onFirstNight: async ctx => { seen.push(ctx.self.alive); },
      }),
    ]);

    await runNight(game, harness);

    expect(game.players[1]!.alive).toBe(true);
    expect(seen).toEqual([true, true]);
  });

  it('does not ask a dead planner without actsWhileDead', async () => {
    const scheduled: number[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'dead-drunk', alive: false }),
    ]);
    const harness = nightHarness(game, [
      pluginWith('dead-drunk', {}, {
        onNightSchedule: (view) => {
          scheduled.push(view.self.seat);
          return [];
        },
      }),
    ]);

    await runNight(game, harness);

    expect(scheduled).toEqual([]);
    expect(harness.requests).toEqual([]);
  });
});
