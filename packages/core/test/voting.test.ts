import { describe, expect, it } from 'vitest';
import { runVoting } from '../src/day/voting.js';
import type { VoteOutcome } from '../src/day/voting.js';
import { DecisionGatewayError } from '../src/ports/decision-gateway.js';
import type { PendingDecision } from '../src/ports/decision-gateway.js';
import { makeDayKit, waitForDecisions } from './day-test-kit.js';
import { testPlayer, testState } from './night-test-kit.js';

/** 按给定座位投赞成票；其余座位放弃（= 定格"没投"）。 */
function castVotes(
  gateway: ReturnType<typeof makeDayKit>['gateway'],
  pending: readonly PendingDecision[],
  inFavor: readonly number[],
): void {
  const yes = new Set(inFavor);
  for (const decision of pending) {
    if (yes.has(decision.ownerSeat!)) {
      gateway.answer(decision.id, 'inFavor');
    } else {
      gateway.abandon(decision.id);
    }
  }
}

function players(...seats: number[]) {
  return seats.map((seat) => testPlayer(seat));
}

describe('pointer voting', () => {
  it('opens every eligible seat at once, in clockwise pointer order from the seat after the nominee', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 2, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 4);

    expect(pending.map((decision) => decision.ownerSeat)).toEqual([3, 4, 1, 2]);
    expect(pending.map((decision) => decision.kind)).toEqual(['vote', 'vote', 'vote', 'vote']);
    expect(pending[0]!.question).toEqual({
      type: 'vote',
      nominee: { seat: 2, alive: true },
      prompt: '是否投票处决座位 2？',
    });

    castVotes(kit.gateway, pending, [1, 3, 4]);
    await expect(result).resolves.toEqual({
      nominee: 2,
      votes: 3,
      threshold: 2,
      result: 'passed',
      tied: false,
    });
  });

  it('freezes ballots in pointer order even when answers arrive out of order', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 2, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 4);

    // 房间层可以提前收下答案；core 只按指针经过的次序定格。
    kit.gateway.answer(pending[3]!.id, 'inFavor');
    kit.gateway.answer(pending[2]!.id, 'inFavor');
    kit.gateway.abandon(pending[1]!.id);
    kit.gateway.abandon(pending[0]!.id);

    await expect(result).resolves.toMatchObject({ votes: 2, result: 'passed' });
    expect(state.log.entries.map((entry) => [entry.type, entry.data])).toEqual([
      ['vote', { voter: 1, nominee: 2, inFavor: true }],
      ['vote', { voter: 2, nominee: 2, inFavor: true }],
      ['voteResult', { nominee: 2, votes: 2, result: 'passed', tied: false }],
    ]);
  });

  it('counts a one-shot dead vote and burns it on freeze; used-up seats are not asked again', async () => {
    const state = testState('day', 2, [
      testPlayer(1),
      testPlayer(2, { alive: false, votes: 1 }),
      testPlayer(3, { alive: false, votes: 0 }),
      testPlayer(4),
    ]);
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 2, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 3);

    // 座位 3 的死人票已用掉，没有投票入口。
    expect(pending.map((decision) => decision.ownerSeat)).toEqual([4, 1, 2]);

    castVotes(kit.gateway, pending, [1, 2, 4]);
    await expect(result).resolves.toMatchObject({ votes: 3, threshold: 1, result: 'passed' });

    expect(state.players[1]!.votes).toBe(0);
    expect(state.players[2]!.votes).toBe(0);

    const replay = runVoting(state, 2, { gateway: kit.gateway });
    const reopened = await waitForDecisions(kit.gateway, 2);
    expect(reopened.map((decision) => decision.ownerSeat)).toEqual([4, 1]);
    castVotes(kit.gateway, reopened, []);
    await replay;
  });

  it('keeps the threshold at half the living players even when dead votes count', async () => {
    const state = testState('day', 3, [
      testPlayer(1),
      testPlayer(2, { alive: false, votes: 1 }),
      testPlayer(3),
      testPlayer(4),
    ]);
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 2, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 4);

    // 3 名存活 → 门槛 2；死人票能把票数推到 2，但不改变门槛。
    castVotes(kit.gateway, pending, [1, 2]);
    await expect(result).resolves.toMatchObject({ votes: 2, threshold: 2, result: 'passed' });
  });

  it('ties with the best tally today and reports it so the pending execution can be cleared', async () => {
    const state = testState('day', 4, players(1, 2, 3, 4));
    state.dayState.nominations.push({
      nominator: 1,
      nominee: 3,
      votes: 2,
      result: 'passed',
    });
    state.dayState.pendingExecution = 3;
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 4, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 2]);

    await expect(result).resolves.toEqual({
      nominee: 4,
      votes: 2,
      threshold: 2,
      result: 'rejected',
      tied: true,
    });
    expect(state.log.entries.at(-1)).toMatchObject({
      type: 'voteResult',
      data: { nominee: 4, votes: 2, result: 'rejected', tied: true },
    });
  });

  it('passes only when the tally strictly beats the best prior tally', async () => {
    const state = testState('day', 4, players(1, 2, 3, 4));
    state.dayState.nominations.push({
      nominator: 1,
      nominee: 3,
      votes: 2,
      result: 'passed',
    });
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 4, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 2, 3]);

    await expect(result).resolves.toMatchObject({ votes: 3, result: 'passed', tied: false });
  });

  it('rejects a tally below the threshold', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 2, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1]);

    await expect(result).resolves.toMatchObject({ votes: 1, threshold: 2, result: 'rejected' });
  });

  it('uses stable decision ids derived from the game, day and nomination sequence', async () => {
    const state = testState('day', 3, players(1, 2, 3));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 2, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 3);

    expect(pending.map((decision) => decision.id)).toEqual([
      'game-1:day3:n1:vote:3',
      'game-1:day3:n1:vote:1',
      'game-1:day3:n1:vote:2',
    ]);

    castVotes(kit.gateway, pending, []);
    await result;
  });

  it('refuses an answer other than inFavor; abstaining means abandoning the decision', async () => {
    const state = testState('day', 1, players(1, 2));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, 1, { gateway: kit.gateway });
    const pending = await waitForDecisions(kit.gateway, 2);

    expect(() => kit.gateway.answer(pending[0]!.id, 'against')).toThrow(DecisionGatewayError);
    expect(kit.gateway.pending()).toHaveLength(2);

    castVotes(kit.gateway, kit.gateway.pending(), []);
    const outcome: VoteOutcome = await result;
    expect(outcome.votes).toBe(0);
  });
});
