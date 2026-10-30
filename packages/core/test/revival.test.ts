import { describe, expect, it } from 'vitest';
import { applyDeath } from '../src/death/stages/apply-death.js';
import { UNLIMITED_VOTES } from '../src/domain/player.js';
import { runNight } from '../src/night/night-pipeline.js';
import type { PlayerRef } from '../src/perception/player-ref.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { applyRevival } from '../src/revival/apply-revival.js';
import { createRevivalActions, RevivalError } from '../src/revival/revival-actions.js';
import { nightHarness, testPlayer, testState } from './night-test-kit.js';

const ref = (seat: number, alive = true): PlayerRef => ({ seat, alive });

describe('revival', () => {
  it('flips the authoritative record and logs a storyteller entry', async () => {
    // 死人票已经投掉（votes: 0）；复活把可用票数翻回活人一侧。
    const state = testState('night', 2, [testPlayer(1, { alive: false, votes: 0 })]);

    await createRevivalActions(state).revive(ref(1, false));

    expect(state.players[0]!.alive).toBe(true);
    expect(state.players[0]!.votes).toBe(UNLIMITED_VOTES);
    expect(state.log.entries).toEqual([
      {
        seq: 1,
        day: 2,
        phase: 'night',
        visibility: { scope: 'storyteller' },
        source: { actor: 'engine' },
        type: 'revival',
        data: { seat: 1 },
      },
    ]);
  });

  it('treats a revival on a living player as a no-op: no log, no callback', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const revived: number[] = [];
    const actions = createRevivalActions(state, {
      onRevived: (seat) => revived.push(seat),
    });

    // The ref's snapshot is stale on purpose: the record decides.
    await actions.revive(ref(1, false));

    expect(state.players[0]!.alive).toBe(true);
    expect(state.log.entries).toEqual([]);
    expect(revived).toEqual([]);
  });

  it('reads the record by seat, not the ref’s alive snapshot', async () => {
    const state = testState('night', 0, [testPlayer(1, { alive: false })]);

    await createRevivalActions(state).revive(ref(1, true));

    expect(state.players[0]!.alive).toBe(true);
    expect(state.log.entries).toHaveLength(1);
  });

  it('throws RevivalError for a seat no player occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);

    await expect(createRevivalActions(state).revive(ref(9, false))).rejects.toBeInstanceOf(
      RevivalError,
    );
  });

  it('notifies the host only when the flip actually happened', async () => {
    const state = testState('night', 0, [testPlayer(1, { alive: false })]);
    const revived: number[] = [];
    const actions = createRevivalActions(state, {
      onRevived: (seat) => revived.push(seat),
    });

    await actions.revive(ref(1, false));
    await actions.revive(ref(1, false));

    expect(revived).toEqual([1]);
    expect(state.log.entries).toHaveLength(1);
  });

  it('lets a revived player die again, re-granting the dead-man vote', () => {
    const player = testPlayer(1, { alive: false, votes: 0 });

    expect(applyRevival(player)).toBe(true);
    expect(player.votes).toBe(UNLIMITED_VOTES);
    expect(applyRevival(player)).toBe(false);
    expect(applyDeath(player)).toBe(true);
    expect(player.alive).toBe(false);
    expect(player.votes).toBe(1);
  });

  it('puts a player revived during the night back on the schedule when their slot is still ahead', async () => {
    const calls: string[] = [];
    const professor: CharacterPlugin = {
      id: 'professor',
      team: 'townsfolk',
      order: 10,
      hooks: {
        onNight: async (ctx) => {
          calls.push('professor');
          await ctx.revive(ref(2, false));
        },
      },
    };
    const late: CharacterPlugin = {
      id: 'late',
      team: 'townsfolk',
      order: 40,
      hooks: {
        onNight: async () => {
          calls.push('late');
        },
      },
    };
    const state = testState('night', 1, [
      testPlayer(1, { role: 'professor' }),
      testPlayer(2, { role: 'late', alive: false }),
    ]);
    const harness = nightHarness(state, [professor, late]);

    await runNight(state, { registry: harness.registry, buildContext: harness.buildContext });

    expect(calls).toEqual(['professor', 'late']);
    expect(state.players[1]!.alive).toBe(true);
  });

  it('does not re-enter tonight once the revived player’s slot has passed', async () => {
    const calls: string[] = [];
    const professor: CharacterPlugin = {
      id: 'professor',
      team: 'townsfolk',
      order: 50,
      hooks: {
        onNight: async (ctx) => {
          calls.push('professor');
          await ctx.revive(ref(2, false));
        },
      },
    };
    const early: CharacterPlugin = {
      id: 'early',
      team: 'townsfolk',
      order: 40,
      hooks: {
        onNight: async () => {
          calls.push('early');
        },
      },
    };
    const state = testState('night', 1, [
      testPlayer(1, { role: 'professor' }),
      testPlayer(2, { role: 'early', alive: false }),
    ]);
    const harness = nightHarness(state, [professor, early]);

    await runNight(state, { registry: harness.registry, buildContext: harness.buildContext });

    expect(calls).toEqual(['professor']);
    expect(state.players[1]!.alive).toBe(true);
  });
});
