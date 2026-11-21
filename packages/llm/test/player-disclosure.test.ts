import { expect, it } from 'vitest';
import { createLlmPlayer, type PlayerContext, type PlayerSpeechOpportunity } from '../src/index.js';
import { context, credentials, model } from './player-fixtures.js';

const speech = { kind: 'public', id: 's', reason: '有人向你提问。' } as const;
const vote = { kind: 'vote', id: 'v', prompt: '是否举手？', nominee: 1, nominator: 2,
  isDead: false, deadVoteAvailable: false, canRaise: true } as const;
const silent = { kind: 'silent' };
const seat = () => ({ ...context(), scriptRoles: [
  { id: 'empath', name: '共情者', ability: '镇民。每晚得知相邻存活玩家中邪恶玩家数量。' },
  { id: 'chef', name: '厨师', ability: '镇民。首夜得知相邻邪恶玩家对数。' },
] });
const privateSource = 'chat:["game-one",["p2","p3"],1]';
const publicSource = 'chat:["game-one","public",1]';
const privateRow = { gameId: 'game-one', day: 1, phase: 'day' as const, seq: 1, senderId: 'p2', recipientId: 'p3', body: '我是共情者。' };
const publicRow = { gameId: 'game-one', day: 1, phase: 'day' as const, seq: 1, senderId: 'p2', body: '我会投。' };

it('keeps style, private planning and disclosure options inside the speech request', async () => {
  const styled = { ...seat(), speechStyle: '先问原话。', strategy: { considerRoleId: null, preferences: { verifyFirst: 0.7 } } };
  const fake = model(silent, { kind: 'vote', raised: false, useDeadVote: false });
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  await player.speak(styled, speech);
  await player.decide(styled, vote);
  const [say, act] = fake.calls.map(call => call.messages);
  expect(say![0]!.content).not.toMatch(/圣徒|吃夜刀/);
  expect(act![0]!.content).not.toMatch(/圣徒|followUps|气泡|伪装候选/);
  const sayData = JSON.parse(say![1]!.content), actData = JSON.parse(act![1]!.content);
  expect(sayData.context).toMatchObject({ speechStyle: styled.speechStyle, strategy: styled.strategy, disclosedToAudience: [] });
  expect(sayData.contract.optionalMemo.considerRoleId).toEqual(['chef', null]);
  expect(sayData.responseExample).toEqual({ answer: { kind: 'public', body: '一条公聊', followUps: [] } });
  expect(JSON.stringify(actData)).not.toMatch(/先问原话|verifyFirst|disclosedToAudience|optionalMemo/);
});

it('anchors each disclosure to its delivered words and only projects it to an eligible audience', async () => {
  const data = { ...seat(), chat: [privateRow, publicRow], disclosedToAudience: [
    { sourceId: privateSource, kind: 'roleClaim' }, { sourceId: publicSource, kind: 'commitment' },
    { sourceId: 'injected-source', kind: 'inference' },
  ] } as const;
  const fake = model(silent);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  for (const task of [speech, { ...speech, kind: 'reply', peerId: 'p3' }, { ...speech, kind: 'reply', peerId: 'p4' },
    { ...speech, kind: 'direct', peerIds: ['p3', 'p4'] }] satisfies PlayerSpeechOpportunity[]) await player.speak(data, task);
  const contexts = fake.calls.map(call => JSON.parse(call.messages[1]!.content).context);
  const pub = { sourceId: publicSource, kind: 'commitment', body: publicRow.body };
  const priv = { sourceId: privateSource, kind: 'roleClaim', body: privateRow.body, peerId: 'p3' };
  expect(contexts.map(x => x.disclosedToAudience)).toEqual([[pub], [priv, pub], [pub], [priv, pub]]);
  expect(contexts[0].coverCandidateIds).toEqual(['chef']);
  expect(contexts[0].viewpoint.claimedRoleId).toBeUndefined();
  expect(contexts[1].viewpoint.claimedRoleId).toBe('empath');
  expect(contexts[3].viewpoint.claimedRoleId).toBeUndefined();
});

it('returns validated private updates separately from the delivered intent, including voluntary silence', async () => {
  const intent = { kind: 'public', body: '我先听。', followUps: ['我觉得这个票型还不明朗。'] };
  const memo = { considerRoleId: 'chef', reconsiderOn: 'nominated', marks: [{ bubble: 1, kind: 'inference' }] };
  const fake = model({ ...intent, memo }, { ...silent, memo: { considerRoleId: null } }, silent);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  expect(await player.speak(seat(), speech)).toEqual({ gameId: 'game-one', playerId: 'p2', requestId: 's', intent, memo });
  expect(await player.speak(seat(), speech)).toMatchObject({ intent: silent, memo: { considerRoleId: null } });
  expect(await player.speak(seat(), speech)).not.toHaveProperty('memo');
  expect(fake.calls).toHaveLength(3);
});

it.each([
  { kind: 'silent', memo: { marks: [{ bubble: 0, kind: 'commitment' }] } },
  { kind: 'public', body: '我先听。', memo: { marks: [{ bubble: 1, kind: 'commitment' }] } },
  { kind: 'public', body: '我先听。', memo: { marks: [{ bubble: 0, kind: 'fact' }] } },
  { kind: 'public', body: '我先听。', memo: { marks: [{ bubble: 0, kind: 'inference', body: '伪造' }] } },
  { kind: 'silent', memo: { considerRoleId: 'unknown' } },
  { kind: 'silent', memo: { reconsiderOn: 'never' } },
  { kind: 'silent', memo: { additional: 'unapproved' } },
])('keeps invalid private metadata inside the existing repair budget', async invalid => {
  const fake = model(invalid, silent);
  const result = await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).speak(seat(), speech);
  expect(result).not.toHaveProperty('memo');
  expect(result.intent).toEqual(silent);
  expect(fake.calls).toHaveLength(2);
});

it('accepts a private memo for speech without presets and rejects it on a decision', async () => {
  const action = { kind: 'vote', raised: false, useDeadVote: false };
  const fake = model({ ...silent, memo: { considerRoleId: null } }, { ...action, memo: {} }, action);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  const result = await player.speak(context(), speech);
  expect(result.memo?.considerRoleId).toBeNull();
  await player.decide(seat(), vote);
  expect(fake.calls).toHaveLength(3);
  expect(JSON.parse(fake.calls[0]!.messages[1]!.content).contract).toHaveProperty('optionalMemo');
  expect(fake.calls[2]!.messages.at(-1)!.content).not.toContain('followUps');
});

it('rejects invalid strategy before transport and snapshots only supported preference keys', async () => {
  const fake = model(silent);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  for (const strategy of [{ preferences: { verifyFirst: 2 } }, { preferences: { forceVote: 1 } }, { considerRoleId: 'unknown' }]) {
    await expect(player.speak({ ...seat(), strategy } as PlayerContext, speech)).rejects.toMatchObject({ reason: 'invalid-request' });
  }
  expect(fake.calls).toHaveLength(0);
});

it('recognizes delivered role claims and withdrawals without requiring the model to annotate them', async () => {
  const fake = model(silent);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  await player.speak({ ...seat(), chat: [privateRow, { ...privateRow, seq: 2, body: '我退水。' },
    { ...privateRow, seq: 3, body: '3号说：“我是厨师。”' }] }, { ...speech, kind: 'reply', peerId: 'p3' });
  const { context: c } = JSON.parse(fake.calls[0]!.messages[1]!.content);
  expect(c.disclosedToAudience.map((r: { kind: string; body: string }) => [r.kind, r.body]))
    .toEqual([['roleClaim', privateRow.body], ['retraction', '我退水。']]);
  expect(c.viewpoint.claimedRoleId).toBeUndefined();
});

it('prioritizes bluffs only from a delivered own reading and resolves catalogue aliases', async () => {
  const data = { ...seat(), scriptRoles: [...seat().scriptRoles, ...['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map(id =>
    ({ id, name: id, ability: '镇民。可以获得夜间信息。' }))] };
  const row = { ...data.information![0]!, bluffRoleIds: ['gamma', 'epsilon', 'unknown'] };
  const fake = model(silent);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  await player.speak({ ...data, information: [row] }, speech);
  await player.speak({ ...data, information: [{ ...row, playerId: 'p3' }] }, speech);
  await player.speak({ ...data, information: [] }, speech);
  const [own, other, base] = fake.calls.map(c => JSON.parse(c.messages[1]!.content).context);
  expect(own.coverCandidateIds).toEqual(['Gamma', 'Epsilon']);
  expect(other).toEqual(base);
  expect(own.viewpoint.claimedRoleId).toBeUndefined();
});

it('prefetches an explicitly considered script role without interpreting it as a delivered claim', async () => {
  const input = { ...seat(), scriptRoles: [...seat().scriptRoles,
    { id: 'spy', name: '间谍', ability: '爪牙。可查看魔典。' }], strategy: { considerRoleId: 'spy' } };
  const fake = model(silent);
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).speak(input, speech);
  const { context: c } = JSON.parse(fake.calls[0]!.messages[1]!.content);
  expect(c.scriptRoles.find((role: { id: string }) => role.id === 'spy').ruleStatus).toBe('full');
  expect(c.viewpoint.claimedRoleId).toBeUndefined();
});

it('retains the latest complete disclosures when repeated old claims exceed the request budget', async () => {
  const chat = Array.from({ length: 90 }, (_, i) => ({ ...publicRow, seq: i + 1,
    body: i === 89 ? '我退水。' : '我是厨师。' + '我先把上次的说法再讲一下。'.repeat(3) }));
  const fake = model(silent);
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, contextMaxChars: 2600 }).speak({ ...seat(), chat }, speech);
  const { context: c, task } = JSON.parse(fake.calls[0]!.messages[1]!.content);
  expect(c.disclosedToAudience.at(-1)).toEqual({ sourceId: 'chat:["game-one","public",90]', kind: 'retraction', body: '我退水。' });
  expect(c.disclosedToAudience).toContainEqual({ sourceId: 'chat:["game-one","public",89]', kind: 'roleClaim', body: chat[88]!.body });
  expect(c.historyTruncated).toBe(true);
  expect(JSON.stringify(c).length + JSON.stringify(task).length).toBeLessThanOrEqual(2600);
});

it('can omit style under pressure while retaining the current audience commitment and the legal task', async () => {
  const input = { ...seat(), chat: [publicRow], disclosedToAudience: [{ sourceId: publicSource, kind: 'commitment' as const }] };
  const base = model(silent);
  await createLlmPlayer({ loadCredentials: credentials, fetch: base.fetch }).speak(input, speech);
  const baseData = JSON.parse(base.calls[0]!.messages[1]!.content);
  const budget = JSON.stringify(baseData.context).length + JSON.stringify(baseData.task).length;
  const tight = model(silent);
  await createLlmPlayer({ loadCredentials: credentials, fetch: tight.fetch, contextMaxChars: budget })
    .speak({ ...input, speechStyle: '核对刚才发言。'.repeat(35) }, speech);
  const { context: c, task } = JSON.parse(tight.calls[0]!.messages[1]!.content);
  expect(c.speechStyle).toBeUndefined();
  expect(c.disclosedToAudience).toEqual([{ sourceId: publicSource, kind: 'commitment', body: publicRow.body }]);
  expect(task).toEqual(speech);
  expect(JSON.stringify(c).length + JSON.stringify(task).length).toBeLessThanOrEqual(budget);
});
