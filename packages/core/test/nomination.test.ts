import { describe, expect, it } from 'vitest';
import { assertCanNominate, nominate, NominationError } from '../src/day/nomination.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { NominationEvent } from '../src/plugin/hooks.js';
import type { PendingDecision } from '../src/ports/decision-gateway.js';
import { makeDayKit } from './day-test-kit.js';
import { testPlayer, testState } from './night-test-kit.js';

function players(...seats: number[]) {
  return seats.map((seat) => testPlayer(seat));
}

/**
 * 跑完一次提名：等投票决策点开出来，按给定座位投赞成票，其余放弃。
 */
async function runNomination(
  kit: ReturnType<typeof makeDayKit>,
  request: { nominator: number; nominee: number },
  inFavor: readonly number[],
) {
  const pending = nominate(kit.state, request, {
    bus: kit.bus,
    gateway: kit.gateway,
  });
  const decisions = await waitFor(kit.gateway, 1);
  const yes = new Set(inFavor);
  for (const decision of decisions) {
    if (yes.has(decision.ownerSeat!)) {
      kit.gateway.answer(decision.id, 'inFavor');
    } else {
      kit.gateway.abandon(decision.id);
    }
  }
  return pending;
}

async function waitFor(
  gateway: ReturnType<typeof makeDayKit>['gateway'],
  atLeast: number,
): Promise<readonly PendingDecision[]> {
  for (let i = 0; i < 100; i += 1) {
    const pending = gateway.pending();
    if (pending.length >= atLeast) {
      return pending;
    }
    await Promise.resolve();
  }
  throw new Error('no decisions were opened');
}

describe('nomination', () => {
  it('emits the nomination before voting, then records the tally and pending execution', async () => {
    const heard: NominationEvent[] = [];
    const watcher: CharacterPlugin = {
      id: 'watcher',
      team: 'townsfolk',
      hooks: {
        onNomination: async (_ctx, event) => {
          heard.push(event);
        },
      },
    };
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2),
      testPlayer(3, { role: 'watcher' }),
      testPlayer(4),
    ]);
    const kit = makeDayKit(state, [watcher]);

    const outcome = await runNomination(kit, { nominator: 1, nominee: 2 }, [1, 3, 4]);

    expect(heard).toEqual([
      {
        type: 'nomination',
        nominator: { seat: 1, alive: true },
        nominee: { seat: 2, alive: true },
      },
    ]);
    expect(outcome).toMatchObject({
      nominator: 1,
      nominee: 2,
      votes: 3,
      result: 'passed',
      tied: false,
      threshold: 2,
    });
    expect(state.dayState.nominations).toEqual([
      { nominator: 1, nominee: 2, votes: 3, result: 'passed' },
    ]);
    expect(state.dayState.pendingExecution).toBe(2);
    // 提名条目先落账，逐票条目与结果跟在后面。
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual([
      'nomination.made',
      'vote.cast',
      'vote.cast',
      'vote.cast',
      'vote.cast',
      'vote.settled',
    ]);
  });

  it('skips voting when a hook demands an immediate execution', async () => {
    const virgin: CharacterPlugin = {
      id: 'virgin',
      team: 'townsfolk',
      hooks: {
        onNomination: async (ctx, event) =>
          event.nominee.seat === ctx.self.seat
            ? { immediateExecution: event.nominator }
            : undefined,
      },
    };
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2, { role: 'virgin' }),
      testPlayer(3),
    ]);
    const kit = makeDayKit(state, [virgin]);

    const outcome = await nominate(state, { nominator: 1, nominee: 2 }, {
      bus: kit.bus,
      gateway: kit.gateway,
    });

    expect(outcome).toEqual({
      nominator: 1,
      nominee: 2,
      votes: 0,
      result: 'rejected',
      tied: false,
      threshold: 0,
      invalidated: false,
      interrupted: true,
      executionSeat: 1,
    });
    // 提名现场被打断：不开票、不落提名记录、不挂待处决项。
    expect(kit.gateway.pending()).toEqual([]);
    expect(state.dayState.nominations).toEqual([]);
    expect(state.dayState.pendingExecution).toBeNull();
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual(['nomination.made']);
  });

  it('closes nominations once an execution has happened today', () => {
    const state = testState('day', 1, players(1, 2, 3));
    state.dayState.executedToday = true;

    expect(() =>
      assertCanNominate(state, { nominator: 1, nominee: 2 }),
    ).toThrow('nominations are closed');
  });

  it('allows a dead nominee but not a dead nominator', async () => {
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2),
      testPlayer(3, { alive: false }),
    ]);
    const kit = makeDayKit(state, []);

    expect(() =>
      assertCanNominate(state, { nominator: 3, nominee: 1 }),
    ).toThrow(NominationError);

    await expect(
      runNomination(kit, { nominator: 1, nominee: 3 }, [1, 2, 3]),
    ).resolves.toMatchObject({ nominee: 3, result: 'passed' });
  });

  it('rejects duplicates: one nomination made and one received per player per day', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);
    await runNomination(kit, { nominator: 1, nominee: 2 }, [1, 2]);

    expect(() =>
      assertCanNominate(state, { nominator: 1, nominee: 3 }),
    ).toThrow('has already nominated today');
    expect(() =>
      assertCanNominate(state, { nominator: 3, nominee: 2 }),
    ).toThrow('has already been nominated today');
    expect(() =>
      assertCanNominate(state, { nominator: 1, nominee: 2 }),
    ).toThrow(NominationError);
    expect(() =>
      assertCanNominate(state, { nominator: 9, nominee: 1 }),
    ).toThrow('no player occupies seat 9');
    expect(() =>
      assertCanNominate(state, { nominator: 1, nominee: 9 }),
    ).toThrow('no player occupies seat 9');
  });

  it('allows a player to nominate themselves', async () => {
    const state = testState('day', 1, players(1, 2, 3));
    const kit = makeDayKit(state, []);

    const outcome = await runNomination(kit, { nominator: 2, nominee: 2 }, [2, 3]);

    expect(outcome).toMatchObject({
      nominator: 2,
      nominee: 2,
      votes: 2,
      result: 'passed',
    });
    expect(state.dayState.pendingExecution).toBe(2);
    // 自提名同时用掉发起与被提名两个额度。
    expect(() =>
      assertCanNominate(state, { nominator: 2, nominee: 1 }),
    ).toThrow('has already nominated today');
    expect(() =>
      assertCanNominate(state, { nominator: 3, nominee: 2 }),
    ).toThrow('has already been nominated today');
  });

  it('clears the pending execution on a tie; a later higher tally takes it back', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);

    // 门槛 2：第一项以 2 票通过。
    await runNomination(kit, { nominator: 1, nominee: 2 }, [1, 2]);
    expect(state.dayState.pendingExecution).toBe(2);

    // 第二项同样 2 票 → 平票，双方都不处决。
    const tied = await runNomination(kit, { nominator: 3, nominee: 4 }, [1, 3]);
    expect(tied).toMatchObject({ votes: 2, result: 'rejected', tied: true });
    expect(state.dayState.pendingExecution).toBeNull();

    // 第三项 3 票，严格超过平票数 → 重新挂上待处决项。
    const passed = await runNomination(kit, { nominator: 2, nominee: 3 }, [1, 2, 3]);
    expect(passed).toMatchObject({ votes: 3, result: 'passed', tied: false });
    expect(state.dayState.pendingExecution).toBe(3);
  });

  it('records an invalidated tally as zero votes and leaves the pending execution alone', async () => {
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4, { role: 'legion' }),
    ]);
    const legion: CharacterPlugin = {
      id: 'legion',
      team: 'demon',
      hooks: {
        passive: {
          // 只在被提名者是自己时作废，好让第一项正常通过。
          voteSettlement: async (_ctx, draft) => draft.nominee.seat === 4,
        },
      },
    };
    const kit = makeDayKit(state, [legion]);

    await runNomination(kit, { nominator: 1, nominee: 2 }, [1, 2]);
    expect(state.dayState.pendingExecution).toBe(2);

    const invalidated = await runNomination(kit, { nominator: 3, nominee: 4 }, [3, 4]);

    expect(invalidated).toMatchObject({
      nominator: 3,
      nominee: 4,
      votes: 0,
      result: 'rejected',
      tied: false,
      invalidated: true,
    });
    expect(state.dayState.nominations).toEqual([
      { nominator: 1, nominee: 2, votes: 2, result: 'passed' },
      { nominator: 3, nominee: 4, votes: 0, result: 'rejected' },
    ]);
    // 作废不是平票：此前挂上的待处决项保留。
    expect(state.dayState.pendingExecution).toBe(2);
  });

  it('does not record a nomination when a hook throws during the nomination event', async () => {
    const explosive: CharacterPlugin = {
      id: 'explosive',
      team: 'townsfolk',
      hooks: {
        onNomination: async () => {
          throw new Error('boom');
        },
      },
    };
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2),
      testPlayer(3, { role: 'explosive' }),
    ]);
    const kit = makeDayKit(state, [explosive]);

    await expect(
      nominate(state, { nominator: 1, nominee: 2 }, {
        bus: kit.bus,
        gateway: kit.gateway,
      }),
    ).rejects.toThrow('boom');

    expect(state.dayState.nominations).toEqual([]);
    expect(kit.gateway.pending()).toEqual([]);
  });
});
