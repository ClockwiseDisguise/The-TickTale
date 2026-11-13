import { impair } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { runNight } from '../src/night/night-pipeline.js';
import { createNightScheduler } from '../src/night/night-scheduler.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks } from '../src/plugin/hooks.js';
import { advanceAbilityInstance } from '../src/status/effect-runtime.js';
import { nightHarness, testPlayer, testState } from './night-test-kit.js';

function plugin(id: string, hooks: CharacterHooks, order = 20): CharacterPlugin {
  return { id, team: 'demon', firstNightOrder: order, order: order + 100, hooks };
}

describe('night resolution', () => {
  it.each([0, 1])('resolves immediately after the wake in night %i at its declared slot', async (day) => {
    const calls: string[] = [];
    const game = testState('night', day, [
      testPlayer(1, { role: 'delayed' }),
      testPlayer(2, { role: 'later' }),
    ]);
    const harness = nightHarness(game, [
      plugin('delayed', {
        onFirstNight: async () => { calls.push('first wake'); },
        onNight: async () => { calls.push('other wake'); },
        onNightResolve: async (ctx, event) => {
          calls.push(`resolve:${ctx.self.role}:${ctx.self.seat}:${event.nightNumber}:${event.wake}`);
        },
      }),
      plugin('later', {
        onFirstNight: async () => { calls.push('later'); },
        onNight: async () => { calls.push('later'); },
      }, 30),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual([
      day === 0 ? 'first wake' : 'other wake',
      `resolve:delayed:1:${day + 1}:completed`,
      'later',
    ]);
  });

  it.each([0, 1])('suppresses only the wake and retains resolution in night %i', async (day) => {
    const calls: string[] = [];
    const game = testState('night', day, [
      testPlayer(1, { role: 'suppressor' }),
      testPlayer(2, { role: 'delayed' }),
      testPlayer(3, { role: 'later' }),
    ]);
    const suppress: CharacterHooks['onNight'] = async (ctx) => {
      calls.push('suppress');
      ctx.night.suppressWake({ seat: 2, alive: true });
    };
    const harness = nightHarness(game, [
      plugin('suppressor', { onFirstNight: suppress, onNight: suppress }, 10),
      plugin('delayed', {
        onFirstNight: async () => { calls.push('wake'); },
        onNight: async () => { calls.push('wake'); },
        onNightResolve: async (_ctx, event) => { calls.push(`resolve:${event.wake}`); },
      }),
      plugin('later', {
        onFirstNight: async () => { calls.push('later'); },
        onNight: async () => { calls.push('later'); },
      }, 30),
    ]);

    await runNight(game, harness);

    expect(calls).toEqual(['suppress', 'resolve:suppressed', 'later']);
  });

  it('schedules resolution without a wake hook and reports none even if suppression is requested', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [
      testPlayer(1, { role: 'resolve-only' }),
      testPlayer(2, { role: 'later' }),
    ]);
    const harness = nightHarness(game, [
      plugin('resolve-only', {
        onNightResolve: async (_ctx, event) => { calls.push(`resolve:${event.wake}`); },
      }),
      plugin('later', { onFirstNight: async () => { calls.push('later'); } }, 30),
    ]);

    const scheduler = createNightScheduler(game, harness.registry);
    scheduler.controlFor(2, 'later').suppressWake({ seat: 1, alive: true });

    await runNight(game, { ...harness, scheduler });

    expect(calls).toEqual(['resolve:none', 'later']);
  });

  it('builds a fresh truthful context after wake mutations', async () => {
    const game = testState('night', 0, [testPlayer(1, { role: 'delayed' }), testPlayer(2)]);
    const seen: boolean[] = [];
    const harness = nightHarness(game, [plugin('delayed', {
      onFirstNight: async () => {
        game.players[1]!.alive = false;
        impair(game.players[0]!, 'drunk');
      },
      onNightResolve: async (ctx) => {
        seen.push(ctx.players.find((player) => player.seat === 2)!.alive);
        // A trusted resolution must retain the real scheduler even when the owner is impaired.
        ctx.night.insert(async () => { seen.push(true); }, { order: 21 });
      },
    })]);

    await runNight(game, harness);

    expect(seen).toEqual([false, true]);
    expect(harness.requests).toHaveLength(3);
  });

  it.each(['death', 'role change'] as const)('invalidates resolution after the owner’s %s during wake', async (change) => {
    const calls: string[] = [];
    const game = testState('night', 0, [testPlayer(1, { role: 'delayed' })]);
    const harness = nightHarness(game, [plugin('delayed', {
      onFirstNight: async () => {
        calls.push('wake');
        if (change === 'death') game.players[0]!.alive = false;
        else game.players[0]!.role = 'replacement';
      },
      onNightResolve: async () => { calls.push('stale resolve'); },
    })]);

    await runNight(game, harness);

    expect(calls).toEqual(['wake']);
    expect(harness.requests).toHaveLength(1);
  });

  it('invalidates the old resolution when a wake changes away and back to the same role', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [testPlayer(1, { role: 'delayed' })]);
    const harness = nightHarness(game, [plugin('delayed', {
      onFirstNight: async () => {
        const owner = game.players[0]!;
        owner.role = 'replacement';
        advanceAbilityInstance(owner);
        owner.role = 'delayed';
        advanceAbilityInstance(owner);
      },
      onNightResolve: async () => { calls.push('stale resolve'); },
    })]);

    await runNight(game, harness);

    expect(calls).toEqual([]);
  });

  it('allows resolution after death when the role actsWhileDead', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [testPlayer(1, { role: 'revenant' })]);
    const revenant = plugin('revenant', {
      onFirstNight: async () => { game.players[0]!.alive = false; },
      onNightResolve: async (ctx) => { calls.push(`resolve:${ctx.self.alive}`); },
    });

    await runNight(game, nightHarness(game, [{ ...revenant, actsWhileDead: true }]));

    expect(calls).toEqual(['resolve:false']);
  });

  it('suppresses the own wake without suppressing inserted actions or resolving twice', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [testPlayer(1, { role: 'delayed' })]);
    const harness = nightHarness(game, [plugin('delayed', {
      onNightSchedule: () => [{ order: 25, action: async (ctx) => {
        calls.push(`inserted:${ctx.self.role}:${ctx.self.seat}`);
      } }],
      onFirstNight: async () => { calls.push('wake'); },
      onNightResolve: async (_ctx, event) => { calls.push(`resolve:${event.wake}`); },
    })]);
    const scheduler = createNightScheduler(game, harness.registry);
    scheduler.controlFor(1, 'delayed').suppressWake({ seat: 1, alive: true });

    await runNight(game, { ...harness, scheduler });

    expect(calls).toEqual(['resolve:suppressed', 'inserted:delayed:1']);
  });

  it('does not carry wake suppression into a replacement role', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [testPlayer(1, { role: 'old' })]);
    const harness = nightHarness(game, [
      plugin('old', { onFirstNight: async () => { calls.push('old wake'); } }),
      plugin('new', {
        onFirstNight: async () => { calls.push('new wake'); },
        onNightResolve: async (_ctx, event) => { calls.push(`new resolve:${event.wake}`); },
      }, 30),
    ]);
    const scheduler = createNightScheduler(game, harness.registry);
    scheduler.controlFor(1, 'old').suppressWake({ seat: 1, alive: true });
    game.players[0]!.role = 'new';
    scheduler.rescheduleAfterRoleChange(1);

    await runNight(game, { ...harness, scheduler });

    expect(calls).toEqual(['new wake', 'new resolve:completed']);
  });

  it('ignores suppression after the scheduler is closed', async () => {
    const calls: string[] = [];
    const game = testState('night', 0, [testPlayer(1, { role: 'delayed' })]);
    const harness = nightHarness(game, [plugin('delayed', {
      onFirstNight: async () => { calls.push('wake'); },
      onNightResolve: async (_ctx, event) => { calls.push(`resolve:${event.wake}`); },
    })]);
    const scheduler = createNightScheduler(game, harness.registry);
    scheduler.close();
    scheduler.controlFor(1, 'delayed').suppressWake({ seat: 1, alive: true });

    await runNight(game, { ...harness, scheduler });

    expect(calls).toEqual(['wake', 'resolve:completed']);
  });
});
