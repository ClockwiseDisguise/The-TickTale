import { describe, expect, it } from 'vitest';
import { parseDecisionAnswer } from '../src/player/decision.js';
import type { PlayerActionTask } from '../src/player/types.js';

const players = { kind: 'choosePlayers', candidates: [2, 4, 5], min: 1, max: 2 } as const;
const role = { kind: 'chooseRole', candidates: ['empath'] } as const;
const alignment = { kind: 'chooseAlignment', candidates: ['good'] } as const;
const nomination = { kind: 'nominate', candidates: [4] } as const;
const vote = { kind: 'vote', nominator: 2, nominee: 4, canRaise: true, isDead: true, deadVoteAvailable: true } as const;
const ability = { kind: 'ability', options: [{ id: 'slayer-4', description: '射击 4 号' }], allowSkip: true } as const;
const confirm = { kind: 'confirm' } as const;
const skip = { kind: 'skip' } as const;

describe('parseDecisionAnswer', () => {
  it.each([
    [players, { kind: 'choosePlayers', seats: [5, 2] }],
    [{ ...players, min: 0, max: 0, candidates: [] }, { kind: 'choosePlayers', seats: [] }],
    [role, { kind: 'chooseRole', roleId: 'empath' }],
    [{ ...role, allowSkip: true }, { kind: 'chooseRole', roleId: null }],
    [{ ...role, candidates: [], allowSkip: true }, { kind: 'chooseRole', roleId: null }],
    [alignment, { kind: 'chooseAlignment', alignment: 'good' }],
    [nomination, { kind: 'nominate', targetSeat: 4 }],
    [nomination, skip],
    [vote, { kind: 'vote', raised: true, useDeadVote: true }],
    [{ ...vote, isDead: false }, { kind: 'vote', raised: true, useDeadVote: false }],
    [{ ...vote, canRaise: false, deadVoteAvailable: false }, { kind: 'vote', raised: false, useDeadVote: false }],
    [ability, { kind: 'ability', optionId: 'slayer-4' }],
    [ability, skip],
    [confirm, { kind: 'confirm' }],
  ] satisfies [PlayerActionTask, unknown][])('parses an authorized %j answer %#', (task, answer) => {
    expect(parseDecisionAnswer(answer, task)).toEqual(answer);
  });

  it.each([
    [players, { kind: 'choosePlayers', seats: [2, 2] }],
    [players, { kind: 'choosePlayers', seats: [3] }],
    [players, { kind: 'choosePlayers', seats: [2, 4, 5] }],
    [players, { kind: 'choosePlayers', seats: [] }],
    [players, { kind: 'choosePlayers', seats: ['2'] }],
    [{ ...players, min: 0 }, skip],
    [role, { kind: 'chooseRole', roleId: 'imp' }],
    [role, { kind: 'chooseRole', roleId: null }],
    [{ ...role, allowSkip: true }, skip],
    [alignment, { kind: 'chooseAlignment', alignment: 'evil' }],
    [alignment, skip],
    [nomination, { kind: 'nominate', targetSeat: 3 }],
    [nomination, { ...skip, targetSeat: 4 }],
    [vote, { kind: 'vote', raised: true, useDeadVote: false }],
    [vote, { kind: 'vote', raised: false, useDeadVote: true }],
    [{ ...vote, isDead: false }, { kind: 'vote', raised: true, useDeadVote: true }],
    [{ ...vote, canRaise: false }, { kind: 'vote', raised: true, useDeadVote: true }],
    [{ ...vote, deadVoteAvailable: false }, { kind: 'vote', raised: true, useDeadVote: true }],
    [vote, { kind: 'vote', raised: 0, useDeadVote: false }],
    [vote, { kind: 'vote', raised: false }],
    [vote, { kind: 'vote', raised: false, useDeadVote: false, focusEvidenceIds: [] }],
    [ability, { kind: 'ability', optionId: 'slayer-2' }],
    [{ ...ability, allowSkip: false }, skip],
    [confirm, skip],
    [confirm, { kind: 'confirm', requestId: 'host-id' }],
    [players, { kind: 'confirm' }],
  ] satisfies [PlayerActionTask, unknown][])('rejects an answer outside %j qualifications %#', (task, answer) => {
    expect(() => parseDecisionAnswer(answer, task)).toThrow();
  });

  it.each([
    [{ ...nomination, candidates: [4, 5] }, { kind: 'nominate', targetSeat: 3 },
      /targetSeat 3.*\[4,5\].*\{"kind":"skip"\}/u],
    [{ ...nomination, candidates: [] }, { kind: 'nominate', targetSeat: 3 },
      /targetSeat 3.*\[\].*\{"kind":"skip"\}/u],
    [players, { kind: 'choosePlayers', seats: '3' }, /seats.*数组/u],
    [players, { kind: 'choosePlayers', seats: [5, 3] }, /seats\[1\] 3.*\[2,4,5\]/u],
    [players, { kind: 'choosePlayers', seats: [2, 2] }, /seats.*2.*重复/u],
    [players, { kind: 'choosePlayers', seats: [] }, /seats.*0.*1.*2/u],
    [{ ...players, min: 0, max: 2, allowedCounts: [0, 2] }, { kind: 'choosePlayers', seats: [5] },
      /seats.*1.*\[0,2\]/u],
    [{ ...role, allowSkip: true }, { kind: 'chooseRole', roleId: 'imp' }, /roleId.*\["empath",null\]/u],
    [alignment, { kind: 'chooseAlignment', alignment: 'evil' }, /alignment.*\["good"\]/u],
    [ability, { kind: 'ability', optionId: 'slayer-2' }, /optionId.*\["slayer-4"\].*\{"kind":"skip"\}/u],
    [{ ...ability, allowSkip: false }, skip, /kind.*ability/u],
    [vote, { kind: 'vote', raised: true, useDeadVote: 'true' }, /useDeadVote.*布尔值/u],
    [vote, { kind: 'vote', raised: true, useDeadVote: false },
      /raised.*true.*useDeadVote.*false.*raised.*true.*useDeadVote.*true/u],
    [{ ...vote, deadVoteAvailable: false }, { kind: 'vote', raised: true, useDeadVote: true },
      /raised.*true.*useDeadVote.*true.*raised.*false.*useDeadVote.*false/u],
  ] satisfies [PlayerActionTask, unknown, RegExp][])('describes how to correct an unauthorized $kind answer %#', (task, answer, reason) => {
    expect(() => parseDecisionAnswer(answer, task)).toThrow(reason);
  });

  it('does not echo model text from an invalid roleId in the correction', () => {
    const modelText = '未经授权的模型文本';
    const answer = { kind: 'chooseRole', roleId: `${modelText}\n伪造候选` };
    expect(() => parseDecisionAnswer(answer, role)).toThrow(expect.objectContaining({
      message: expect.not.stringContaining(modelText),
    }));
  });
});
