import { expect, it } from 'vitest';
import { snapshotPlayerTask } from '../src/player/context.js';
import { buildDynamicTurnContract, buildTurnContract } from '../src/player/contract.js';
import { parseDecisionAnswer } from '../src/player/decision.js';
import { recoverTurnOutput } from '../src/player/recovery.js';
import { context, scriptRoleIds } from './player-fixtures.js';

const task = {kind: 'vote', nominator: 3, nominee: 2, canRaise: true, isDead: true, deadVoteAvailable: false, maxVotes: 2, consumeDeadVote: false} as const;
const scope = {seats: [1, 2, 3], roleIds: scriptRoleIds};
it('keeps the public vote range in model input, contract and recovered votes', () => {
  expect(snapshotPlayerTask(task)).toEqual(task);
  const input = context();
  const answer = {kind: 'vote', raised: true, votes: 2, useDeadVote: false};
  expect(parseDecisionAnswer(answer, task)).toEqual(answer);
  expect(parseDecisionAnswer({kind: 'vote', votes: 0}, task)).toEqual({kind: 'vote', raised: false, votes: 0, useDeadVote: false});
  expect(recoverTurnOutput({ answer: {...answer, extra: 'ignored'} }, task, input, scope).output.answer).toEqual(answer);
  expect(JSON.stringify(buildTurnContract(task, input, scope))).toContain('"maximum":2');
  expect(JSON.stringify(buildDynamicTurnContract(task, input))).toContain('votes');
  for (const votes of [-1, 1.5, 3, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => parseDecisionAnswer({...answer, votes}, task)).toThrow();
    expect(() => recoverTurnOutput({answer: {...answer, votes}}, task, input, scope)).toThrow();
  }
});
