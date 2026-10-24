import { describe, expect, it } from 'vitest';
import { runNight } from '../src/night/night-pipeline.js';
import { NightScheduleError } from '../src/night/night-scheduler.js';
import type { NightContext } from '../src/night/night-context.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { NightAction } from '../src/plugin/hooks.js';
import { nightHarness, testPlayer, testState } from './night-test-kit.js';

function pluginWith(
  id: string,
  spec: { firstNightOrder?: number; order?: number },
  hooks: { onFirstNight?: NightAction; onNight?: NightAction } = {},
): CharacterPlugin {
  return {
    id,
    team: 'townsfolk',
    ...(spec.firstNightOrder !== undefined ? { firstNightOrder: spec.firstNightOrder } : {}),
    ...(spec.order !== undefined ? { order: spec.order } : {}),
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
    // The builder saw the authoritative record and the entry's role.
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
          // Borrowed-ability pattern (Architecture.md §4): the ping must run
          // at slot 57 but never leak another player's identity.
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
          // Seat 1's own entry already ran; the call drops nothing.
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
});
