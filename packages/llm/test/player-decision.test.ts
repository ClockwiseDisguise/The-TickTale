import { describe, expect, it } from 'vitest';
import { createLlmPlayer, type PlayerQuestion } from '../src/index.js';
import { context, credentials, model } from './player-fixtures.js';

describe('player decisions', () => {
  it.each([
    [{ id: 'night', kind: 'choosePlayers', prompt: '选择两人', candidates: [1, 3, 4], min: 2, max: 2 }, { kind: 'choosePlayers', seats: [1, 4] }],
    [{ id: 'role', kind: 'chooseRole', prompt: '选择伪装', candidates: ['chef', 'monk'] }, { kind: 'chooseRole', roleId: 'chef' }],
    [{ id: 'alignment', kind: 'chooseAlignment', prompt: '选择阵营', candidates: ['good', 'evil'] }, { kind: 'chooseAlignment', alignment: 'evil' }],
    [{ id: 'nom', kind: 'nominate', prompt: '是否提名', candidates: [3, 4] }, { kind: 'nominate', targetSeat: 4 }],
    [{ id: 'abstain', kind: 'nominate', prompt: '是否提名', candidates: [3] }, { kind: 'skip' }],
    [{ id: 'vote', kind: 'vote', prompt: '是否处决', nominator: 1, nominee: 3, canRaise: true, isDead: true, deadVoteAvailable: true }, { kind: 'vote', raised: true, useDeadVote: true }],
    [{ id: 'shot', kind: 'ability', prompt: '猎手是否开枪', options: [{ id: 'shoot-3', description: '向三号开枪' }], allowSkip: true }, { kind: 'ability', optionId: 'shoot-3' }],
  ] as const)('returns a bound, typed intent for %j', async (question, answer) => {
    const fake = model(answer);
    const result = await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).decide(context(), question);
    expect(result).toEqual({ gameId: 'game-one', playerId: 'p2', requestId: question.id, intent: answer });
  });

  it.each([
    [{ id: 'n', kind: 'choosePlayers', prompt: '选两人', candidates: [1, 3], min: 2, max: 2 }, { kind: 'choosePlayers', seats: [1, 1] }],
    [{ id: 'n', kind: 'choosePlayers', prompt: '选一人', candidates: [1, 3], min: 1, max: 1 }, { kind: 'choosePlayers', seats: [5] }],
    [{ id: 'n', kind: 'choosePlayers', prompt: '必须选', candidates: [1], min: 1, max: 1 }, { kind: 'skip' }],
    [{ id: 'n', kind: 'nominate', prompt: '提名', candidates: [3] }, { kind: 'nominate', targetSeat: 1 }],
    [{ id: 'v', kind: 'vote', prompt: '管家等待宿主', nominator: 1, nominee: 3, canRaise: false, isDead: false, deadVoteAvailable: false }, { kind: 'vote', raised: true, useDeadVote: false }],
    [{ id: 'v', kind: 'vote', prompt: '死亡票耗尽', nominator: 1, nominee: 3, canRaise: true, isDead: true, deadVoteAvailable: false }, { kind: 'vote', raised: true, useDeadVote: true }],
    [{ id: 'v', kind: 'vote', prompt: '确认死亡票', nominator: 1, nominee: 3, canRaise: true, isDead: true, deadVoteAvailable: true }, { kind: 'vote', raised: true, useDeadVote: false }],
    [{ id: 'a', kind: 'ability', prompt: '开枪', options: [{ id: 'shoot-3', description: '向三号开枪' }] }, { kind: 'ability', optionId: 'shoot-5' }],
    [{ id: 'r', kind: 'chooseRole', prompt: '伪装', candidates: ['chef'] }, { kind: 'chooseRole', roleId: 'imp' }],
  ] satisfies readonly (readonly [PlayerQuestion, unknown])[])('rejects an illegal intent %#', async (question, answer) => {
    const fake = model(answer);
    await expect(createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).decide(context(), question))
      .rejects.toMatchObject({ reason: 'failed', attempts: 1, requests: 2 });
  });

  it('returns a mandatory confirmation without loading credentials', async () => {
    const player = createLlmPlayer({ loadCredentials: async () => { throw new Error('unexpected credential access'); } });
    expect((await player.decide(context(), { id: 'confirm', kind: 'confirm', prompt: '已阅读' })).intent).toEqual({ kind: 'confirm' });
  });

  it('rejects inconsistent candidate bounds before calling a model', async () => {
    const player = createLlmPlayer({ loadCredentials: async () => { throw new Error('unexpected credential access'); } });
    await expect(player.decide(context(), { id: 'n', kind: 'choosePlayers', prompt: '两人', candidates: [1], min: 2, max: 2 }))
      .rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  });

  it.each([
    { id: 'r', kind: 'chooseRole', prompt: '必须选角色', candidates: [] },
    { id: 'a', kind: 'chooseAlignment', prompt: '必须选阵营', candidates: [] },
    { id: 'ability', kind: 'ability', prompt: '必须使用能力', options: [] },
  ] satisfies PlayerQuestion[])('rejects an impossible mandatory question %j', async question => {
    await expect(createLlmPlayer({ loadCredentials: async () => { throw new Error('must not load'); } }).decide(context(), question))
      .rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  });

  it('offers the actual skip shape for an optional question with no candidates', async () => {
    const fake = model({ kind: 'skip' });
    const result = await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).decide(context(), {
      id: 'r', kind: 'chooseRole', prompt: '本次无可选角色', candidates: [], allowSkip: true,
    });
    expect(result.intent).toEqual({ kind: 'skip' });
    const contract = JSON.parse(fake.calls[0]!.messages[1]!.content).contract;
    expect(contract.alternatives).toEqual([{ kind: 'skip' }]);
  });

  it.each([
    [{ id: 'nom', kind: 'nominate', prompt: '是否提名', candidates: [3, 4] }, { kind: 'nominate', targetSeat: 4 }],
    [{ id: 'ability', kind: 'ability', prompt: '是否开枪', options: [{ id: 'shot-a', description: '甲' }, { id: 'shot-b', description: '乙' }], allowSkip: true }, { kind: 'ability', optionId: 'shot-b' }],
  ] as const)('parses either candidate order without privileging a candidate in the format guide %#', async (question, answer) => {
    const reversed = question.kind === 'nominate' ? { ...question, candidates: [...question.candidates].reverse() }
      : { ...question, options: [...question.options].reverse() };
    const fake = model(answer);
    const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
    for (const task of [question, reversed]) expect((await player.decide(context(), task)).intent).toEqual(answer);
    const prompts = fake.calls.map(call => JSON.parse(call.messages[1]!.content));
    expect(prompts.map(prompt => prompt.task)).toEqual([question, reversed]);
    expect(prompts[0]!.contract).toEqual(prompts[1]!.contract);
    for (const prompt of prompts) expect(prompt.responseExample).toBeUndefined();
  });

  it.each([false, true])('describes both legal ballot shapes and validates each (dead=%s)', async isDead => {
    const raise = { kind: 'vote', raised: true, useDeadVote: isDead };
    const lower = { kind: 'vote', raised: false, useDeadVote: false };
    const fake = model(raise, lower);
    const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
    const task = { id: 'v', kind: 'vote', prompt: '是否处决', nominator: 1, nominee: 3, canRaise: true, isDead, deadVoteAvailable: isDead } as const;
    expect((await player.decide(context(), task)).intent).toEqual(raise);
    expect((await player.decide(context(), task)).intent).toEqual(lower);
    const prompt = JSON.parse(fake.calls[0]!.messages[1]!.content);
    expect(prompt.contract.alternatives).toHaveLength(2);
    expect(prompt.contract.alternatives).toEqual(expect.arrayContaining([raise, lower]));
    expect(prompt.responseExample).toBeUndefined();
  });
});
