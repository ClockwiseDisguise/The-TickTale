import { effectStatus } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { recordGameEvent } from '../src/journal/index.js';
import { runVoting } from '../src/day/voting.js';
import type { VoteOutcome } from '../src/day/voting.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { VoteDraft, VoteResultEvent } from '../src/plugin/hooks.js';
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

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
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
      invalidated: false,
    });
  });

  it('freezes ballots in pointer order even when answers arrive out of order', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);

    // 房间层可以提前收下答案；core 只按指针经过的次序定格。
    kit.gateway.answer(pending[3]!.id, 'inFavor');
    kit.gateway.answer(pending[2]!.id, 'inFavor');
    kit.gateway.abandon(pending[1]!.id);
    kit.gateway.abandon(pending[0]!.id);

    await expect(result).resolves.toMatchObject({ votes: 2, result: 'passed' });
    expect(state.journal.entries.map(e=>e.event)).toEqual([
      {type:'vote.cast',nominee:2,casts:[
        {voter:3,inFavor:false,deadVoteConsumed:false},
        {voter:4,inFavor:false,deadVoteConsumed:false},
        {voter:1,inFavor:true,deadVoteConsumed:false},
        {voter:2,inFavor:true,deadVoteConsumed:false},
      ]},
      {type:'vote.settled',nominator:1,nominee:2,votes:2,threshold:2,result:'passed',tied:false,invalidated:false},
    ]);
  });

  it('keeps exhausted seats in the pointer and counts each actual dead vote only once', async () => {
    const state = testState('day', 2, [
      testPlayer(1),
      testPlayer(2, { alive: false, votes: 1 }),
      testPlayer(3, { alive: false, votes: 0 }),
      testPlayer(4),
    ]);
    for (const seat of [2,3]) recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat,alive:false}});
    recordGameEvent(state,{audience:{kind:'public'},event:{type:'vote.cast',nominee:4,casts:[{voter:3,inFavor:true,deadVoteConsumed:true}]}});
    const kit = makeDayKit(state, []);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);

    // Publicly spent seats keep the same attempt slot even when no actual token remains.
    expect(pending.map((decision) => decision.ownerSeat)).toEqual([3, 4, 1, 2]);

    castVotes(kit.gateway, pending, [1, 2, 4]);
    await expect(result).resolves.toMatchObject({ votes: 3, threshold: 1, result: 'passed' });

    expect(state.players[1]!.votes).toBe(0);
    expect(state.players[2]!.votes).toBe(0);

    const replay = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const reopened = await waitForDecisions(kit.gateway, 4);
    expect(reopened.map((decision) => decision.ownerSeat)).toEqual([3, 4, 1, 2]);
    castVotes(kit.gateway, reopened, [2, 3]);
    await expect(replay).resolves.toMatchObject({votes: 0});
  });

  it('keeps the threshold at half the living players even when dead votes count', async () => {
    const state = testState('day', 3, [
      testPlayer(1),
      testPlayer(2, { alive: false, votes: 1 }),
      testPlayer(3),
      testPlayer(4),
    ]);
    const kit = makeDayKit(state, []);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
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

    const result = runVoting(state, { nominator: 1, nominee: 4 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 2]);

    await expect(result).resolves.toEqual({
      nominee: 4,
      votes: 2,
      threshold: 2,
      result: 'rejected',
      tied: true,
      invalidated: false,
    });
    expect(state.journal.entries.at(-1)?.event).toMatchObject({type:'vote.settled', nominee: 4, votes: 2, result: 'rejected', tied: true });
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

    const result = runVoting(state, { nominator: 1, nominee: 4 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 2, 3]);

    await expect(result).resolves.toMatchObject({ votes: 3, result: 'passed', tied: false });
  });

  it('rejects a tally below the threshold', async () => {
    const state = testState('day', 1, players(1, 2, 3, 4));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1]);

    await expect(result).resolves.toMatchObject({ votes: 1, threshold: 2, result: 'rejected' });
  });

  it('uses stable decision ids derived from the game, day and nomination sequence', async () => {
    const state = testState('day', 3, players(1, 2, 3));
    const kit = makeDayKit(state, []);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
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

    const result = runVoting(state, { nominator: 2, nominee: 1 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 2);

    expect(() => kit.gateway.answer(pending[0]!.id, 'against')).toThrow(DecisionGatewayError);
    expect(kit.gateway.pending()).toHaveLength(2);

    castVotes(kit.gateway, kit.gateway.pending(), []);
    const outcome: VoteOutcome = await result;
    expect(outcome.votes).toBe(0);
  });

  it('emits the final tally to onVoteResult with each settled ballot', async () => {
    const state = testState('day', 1, [
      testPlayer(1),
      testPlayer(2),
      testPlayer(3, { role: 'watcher' }),
      testPlayer(4),
    ]);
    const results: VoteResultEvent[] = [];
    const watcher: CharacterPlugin = {
      id: 'watcher',
      team: 'townsfolk',
      hooks: {
        onVoteResult: async (_ctx, event) => {
          results.push(event);
        },
      },
    };
    const kit = makeDayKit(state, [watcher]);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 3, 4]);
    await result;

    expect(results).toEqual([
      {
        type: 'voteResult',
        nominator: { seat: 1, alive: true },
        nominee: { seat: 2, alive: true },
        ballots: [
          { voter: { seat: 3, alive: true }, votes: 1 },
          { voter: { seat: 4, alive: true }, votes: 1 },
          { voter: { seat: 1, alive: true }, votes: 1 },
        ],
        votes: 3,
        threshold: 2,
        result: 'passed',
        tied: false,
        invalidated: false,
      },
    ]);
  });

  it('lets a living healthy plugin invalidate the whole tally', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'legion' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const seen: VoteDraft[] = [];
    const legion: CharacterPlugin = {
      id: 'legion',
      team: 'demon',
      hooks: {
        passive: {
          voteSettlement: async (_ctx, draft) => {
            seen.push(draft);
            return draft.ballots.length > 0;
          },
        },
      },
    };
    const kit = makeDayKit(state, [legion]);

    const result = runVoting(state, { nominator: 2, nominee: 3 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [4, 1, 2]);
    await expect(result).resolves.toEqual({
      nominee: 3,
      votes: 0,
      threshold: 2,
      result: 'rejected',
      tied: false,
      invalidated: true,
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.ballots.map((ballot) => [ballot.voter.seat, ballot.votes])).toEqual([
      [4, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(state.journal.entries.at(-1)?.event).toMatchObject({
      type: 'vote.settled',
        nominee: 3,
        votes: 0,
        result: 'rejected',
        tied: false,
        invalidated: true,
    });
  });

  it('lets a settlement hook rewrite one ballot before the tally is computed', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'butler' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const butler: CharacterPlugin = {
      id: 'butler',
      team: 'townsfolk',
      hooks: {
        passive: {
          voteSettlement: async (ctx, draft) => {
            // 主人没投票：管家这票不算。
            if (draft.ballots.some((ballot) => ballot.voter.seat === 2)) {
              return false;
            }
            const own = draft.ballots.find((ballot) => ballot.voter.seat === ctx.self.seat);
            if (own) {
              own.votes = 0;
            }
            return false;
          },
        },
      },
    };
    const kit = makeDayKit(state, [butler]);

    // 投票顺序 [4, 1, 2, 3]；管家（1）与 4 投赞成，主人（2）没投。
    const result = runVoting(state, { nominator: 1, nominee: 3 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [4, 1]);

    await expect(result).resolves.toEqual({
      nominee: 3,
      votes: 1,
      threshold: 2,
      result: 'rejected',
      tied: false,
      invalidated: false,
    });
    expect(state.journal.entries.at(-1)?.event).toMatchObject({type:'vote.settled',
        nominee: 3,
        votes: 1,
        result: 'rejected',
        tied: false,
        invalidated: false,
    });
    expect(state.journal.entries.filter(e=>e.event.type==='rule.applied')).toEqual(expect.arrayContaining([expect.objectContaining({audience:{kind:'truth'},event:expect.objectContaining({rule:'ballotAdjusted',targetSeat:1,votesAfter:0})})]));

  });

  it('lets a settlement hook turn a ballot negative', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'vote-eater' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const eater: CharacterPlugin = {
      id: 'vote-eater',
      team: 'minion',
      hooks: {
        passive: {
          voteSettlement: async (_ctx, draft) => {
            const target = draft.ballots.find((ballot) => ballot.voter.seat === 4);
            if (target) {
              target.votes = -1;
            }
            return false;
          },
        },
      },
    };
    const kit = makeDayKit(state, [eater]);

    // 被提名者 2，指针 [3, 4, 1, 2]；3、4、1 投赞成，4 的票算负数。
    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [3, 4, 1]);

    await expect(result).resolves.toEqual({
      nominee: 2,
      votes: 1,
      threshold: 2,
      result: 'rejected',
      tied: false,
      invalidated: false,
    });
    expect(state.journal.entries.at(-1)?.event).toMatchObject({
      type: 'vote.settled', votes: 1, result: 'rejected'});
    expect(state.journal.entries.filter(e=>e.event.type==='rule.applied')).toEqual(expect.arrayContaining([expect.objectContaining({audience:{kind:'truth'},event:expect.objectContaining({targetSeat:4,votesAfter:-1})})]));
  });

  it('lets an impaired trusted plugin decide how to settle votes', async () => {
    const state = testState('day', 1, [
      testPlayer(1, {
        role: 'legion',
        status: effectStatus('drunk'),
      }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    let asked = 0;
    const legion: CharacterPlugin = {
      id: 'legion',
      team: 'demon',
      hooks: {
        passive: {
          voteSettlement: async () => {
            asked += 1;
            return true;
          },
        },
      },
    };
    const kit = makeDayKit(state, [legion]);

    const result = runVoting(state, { nominator: 2, nominee: 3 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [4, 1, 2]);

    await expect(result).resolves.toMatchObject({ votes: 0, result: 'rejected', invalidated: true });
    expect(asked).toBe(1);
  });

  it('does not ask a dead owner to settle votes', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'legion', alive: false, votes: 0 }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    let asked = 0;
    const legion: CharacterPlugin = {
      id: 'legion',
      team: 'demon',
      hooks: {
        passive: {
          voteSettlement: async () => {
            asked += 1;
            return true;
          },
        },
      },
    };
    const kit = makeDayKit(state, [legion]);

    const result = runVoting(state, { nominator: 2, nominee: 3 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 3);
    castVotes(kit.gateway, pending, [4, 2, 3]);

    await expect(result).resolves.toMatchObject({ votes: 3, result: 'passed', invalidated: false });
    expect(asked).toBe(0);
  });

  it('reports a negative settled total and keeps the signed tally in the log', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'vote-eater' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const eater: CharacterPlugin = {
      id: 'vote-eater',
      team: 'minion',
      hooks: {
        passive: {
          voteSettlement: async (ctx, draft) => {
            const own = draft.ballots.find((ballot) => ballot.voter.seat === ctx.self.seat);
            if (own) {
              own.votes = -1;
            }
            return false;
          },
        },
      },
    };
    const kit = makeDayKit(state, [eater]);

    // 被提名者 2，指针 [3, 4, 1, 2]；只有负数票座位 1 投了赞成，总票数为 -1。
    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1]);

    await expect(result).resolves.toEqual({
      nominee: 2,
      votes: -1,
      threshold: 2,
      result: 'rejected',
      tied: false,
      invalidated: false,
    });
    expect(state.journal.entries.at(-1)?.event).toMatchObject({
      type: 'vote.settled', votes: -1, result: 'rejected'});
    expect(state.journal.entries.filter(e=>e.event.type==='rule.applied')).toEqual(expect.arrayContaining([expect.objectContaining({audience:{kind:'truth'},event:expect.objectContaining({targetSeat:1,votesAfter:-1})})]));
  });

  it('keeps a dead voter flagged in the vote log and the final ballots', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { alive: false, votes: 1 }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4, { role: 'watcher' }),
    ]);
    const results: VoteResultEvent[] = [];
    const watcher: CharacterPlugin = {
      id: 'watcher',
      team: 'townsfolk',
      hooks: {
        onVoteResult: async (_ctx, event) => {
          results.push(event);
        },
      },
    };
    const kit = makeDayKit(state, [watcher]);

    // 被提名者 3，指针 [4, 1, 2, 3]；死者座位 1 用一次性死人票投赞成。
    const result = runVoting(state, { nominator: 2, nominee: 3 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1]);
    await result;

    expect(state.journal.entries.filter(e=>e.event.type==='vote.cast').map(e=>e.event)).toEqual([
      {type:'vote.cast',nominee:3,casts:[
        {voter:4,inFavor:false,deadVoteConsumed:false},
        {voter:1,inFavor:true,deadVoteConsumed:true},
        {voter:2,inFavor:false,deadVoteConsumed:false},
        {voter:3,inFavor:false,deadVoteConsumed:false},
      ]},
    ]);
    expect(state.journal.entries.at(-1)?.event).toMatchObject({type:'vote.settled',nominee:3,votes:1,result:'rejected',tied:false,invalidated:false});
    expect(results[0]!.ballots).toEqual([{ voter: { seat: 1, alive: false }, votes: 1 }]);
  });

  it('asks settlement owners in seat order, so later hooks see earlier rewrites', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'first-settlement' }),
      testPlayer(2),
      testPlayer(3, { role: 'second-settlement' }),
      testPlayer(4),
    ]);
    let seenBySecond: Array<[number, number]> = [];
    const first: CharacterPlugin = {
      id: 'first-settlement',
      team: 'townsfolk',
      hooks: {
        passive: {
          voteSettlement: async (ctx, draft) => {
            const own = draft.ballots.find((ballot) => ballot.voter.seat === ctx.self.seat);
            if (own) {
              own.votes = 0;
            }
            return false;
          },
        },
      },
    };
    const second: CharacterPlugin = {
      id: 'second-settlement',
      team: 'townsfolk',
      hooks: {
        passive: {
          voteSettlement: async (_ctx, draft) => {
            seenBySecond = draft.ballots.map((ballot) => [ballot.voter.seat, ballot.votes]);
            return false;
          },
        },
      },
    };
    const kit = makeDayKit(state, [first, second]);

    // 指针 [3, 4, 1, 2]；3、1 投赞成。座位 1 的钩子先跑并把 1 的票改成 0。
    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 3]);
    await result;

    expect(seenBySecond).toEqual([
      [3, 1],
      [1, 0],
    ]);
  });

  it('rejects a non-integer settled ballot weight', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'broken' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const broken: CharacterPlugin = {
      id: 'broken',
      team: 'townsfolk',
      hooks: {
        passive: {
          voteSettlement: async (ctx, draft) => {
            const own = draft.ballots.find((ballot) => ballot.voter.seat === ctx.self.seat);
            if (own) {
              own.votes = 1.5;
            }
            return false;
          },
        },
      },
    };
    const kit = makeDayKit(state, [broken]);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1]);

    await expect(result).rejects.toThrow('must be a safe integer');
  });

  it('rejects a settled total outside the safe integer range', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'overflow' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const overflow: CharacterPlugin = {
      id: 'overflow',
      team: 'minion',
      hooks: {
        passive: {
          voteSettlement: async (_ctx, draft) => {
            // 每张票都是安全整数，两张相加就越过安全整数范围。
            for (const ballot of draft.ballots) {
              ballot.votes = Number.MAX_SAFE_INTEGER;
            }
            return false;
          },
        },
      },
    };
    const kit = makeDayKit(state, [overflow]);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [1, 3]);

    await expect(result).rejects.toThrow('settled vote total must be a safe integer');
  });

  it('reports the nominee as dead when settlement kills them before the tally is emitted', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'assassin' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const results: VoteResultEvent[] = [];
    const assassin: CharacterPlugin = {
      id: 'assassin',
      team: 'minion',
      hooks: {
        passive: {
          voteSettlement: async (ctx) => {
            await ctx.kill({ seat: 2, alive: true });
            return false;
          },
        },
        onVoteResult: async (_ctx, event) => {
          results.push(event);
        },
      },
    };
    const kit = makeDayKit(state, [assassin]);

    const result = runVoting(state, { nominator: 1, nominee: 2 }, { gateway: kit.gateway, bus: kit.bus });
    const pending = await waitForDecisions(kit.gateway, 4);
    castVotes(kit.gateway, pending, [3, 4]);
    await result;

    expect(state.players.find((player) => player.seat === 2)!.alive).toBe(false);
    expect(results).toHaveLength(1);
    expect(results[0]!.nominator).toEqual({ seat: 1, alive: true });
    expect(results[0]!.nominee).toEqual({ seat: 2, alive: false });
  });
  it('propagates gateway shutdown without inventing abstentions',async()=>{
    const state=testState('day',1,players(1,2,3,4));
    const kit=makeDayKit(state,[]);
    const pending=runVoting(state,{nominator:1,nominee:2},{gateway:kit.gateway,bus:kit.bus});
    await waitForDecisions(kit.gateway,4);
    kit.gateway.close();
    await expect(pending).rejects.toThrow('gateway closed');
    expect(state.journal.entries).toEqual([]);
  });

});

it('keeps an unconsented raw hand without charging a privately dead voter', async () => {
  const state = testState('day', 1, [testPlayer(1, { alive: false, votes: 1 }), testPlayer(2), testPlayer(3)]);
  const kit = makeDayKit(state, []);
  const result = runVoting(state, {nominator: 2, nominee: 3}, {gateway: kit.gateway, bus: kit.bus});
  for (const decision of await waitForDecisions(kit.gateway, 3)) {
    if (decision.ownerSeat === 1) kit.gateway.answer(decision.id, {votes: 1, useDeadVote: false});
    else kit.gateway.abandon(decision.id);
  }
  expect((await result).votes).toBe(0);
  expect(state.players[0]!.votes).toBe(1);
  expect(state.journal.entries.find(e => e.event.type === 'vote.cast')?.event).toMatchObject({
    casts: expect.arrayContaining([{voter: 1, inFavor: true, deadVoteConsumed: false}]),
  });
});
