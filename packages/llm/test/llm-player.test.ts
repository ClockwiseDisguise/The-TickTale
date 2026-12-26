import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createLlmPlayer, type ChatFetch, type ChatHttpResponse, type LlmPlayerCallMetrics, type LlmPlayerOptions,
  type PlayerActionTask, type PlayerContent, type PlayerSpeechTask, type RequestReceipt } from '../src/index.js';
import { loadPlayerPromptText } from '../src/player/content.js';
import { applyStatePatch } from '../src/player/state.js';
import { completion, context, credentials, expandHistory, model, personaCard, scriptRoleIds, scriptRoles, withoutRecordIds } from './player-fixtures.js';

const speech = { kind: 'speech', channel: 'public', trigger: 'opening', prompt: ' 开场原文 ' } as const satisfies PlayerSpeechTask;
const vote = { kind: 'vote', nominator: 1, nominee: 3, canRaise: true, isDead: false, deadVoteAvailable: false } as const satisfies PlayerActionTask;
const nominate = { kind: 'nominate', candidates: [3, 4] } as const satisfies PlayerActionTask;
const binding = { gameId: 'game-one', playerId: 'p2', requestId: 'host-1' };
const speechCall = { ...binding, requestTask: 'public-chat' } as const;
const voteCall = { ...binding, requestTask: 'vote' } as const;
const nominationCall = { ...binding, requestTask: 'nomination' } as const;
const abilityCall = { ...binding, requestTask: 'ability' } as const;
const silent = { update: {}, answer: { silent: true } };
const presetCapabilities = { thinking: true, reasoningEfforts: ['low', 'high', 'max'] as const };
const loweredVote = { update: {}, answer: { kind: 'vote', raised: false, useDeadVote: false } };
const confirmTask = { kind: 'confirm' } as const satisfies PlayerActionTask;
const confirm = { update: {}, answer: confirmTask };
let content: PlayerContent;

it.each([
  { thinking: true, modes: ['enabled', 'disabled'], efforts: ['low', undefined] },
  { thinking: false, modes: [undefined, undefined], efforts: ['low', 'low'] },
])('adapts player defaults and format repair to preset capabilities: thinking=$thinking', async ({ thinking, modes, efforts }) => {
  const fake = model({ invalid: true }, confirm);
  const reservations: number[] = [];
  await player({ fetch: fake.fetch, loadCredentials: async () => [{
    baseUrl: 'https://custom.test/chat/completions', apiKey: 'k', model: 'alias', reasoningEffort: 'low',
    capabilities: { thinking, reasoningEfforts: ['low'], maxOutputTokens: 800 },
  }], reserveAttempt: (_task, _id, weight) => { reservations.push(weight.maxOutputTokens); return () => {}; },
  }).decide(context(), confirmTask, abilityCall);
  expect(fake.calls.map(row => row.max_tokens)).toEqual([800, 800]);
  expect(fake.calls.map(row => row.thinking?.type)).toEqual(modes);
  expect(fake.calls.map(row => row.reasoning_effort)).toEqual(efforts);
  expect(reservations).toEqual([800, 800]);
});

beforeAll(async () => {
  const rulesSource = { version: 'rules-v1', digest: 'rules-digest' };
  content = {
    prompts: await loadPlayerPromptText(),
    strategies: { version: 'cards-v1', digest: 'cards-digest', rulesSource,
      cards: { empath: '共情者打法', imp: '小恶魔打法', unknown: '未知打法' } },
    roleActions: { version: 'cards-v1', digest: 'cards-digest', rulesSource, cards: { imp: '小恶魔行动卡' } },
    personas: { version: 'cards-v1', digest: 'cards-digest', rulesSource, cards: { 'pink-elf': personaCard } },
    rulesSource,
  };
});
afterEach(() => vi.useRealTimers());

function player(options: Partial<LlmPlayerOptions> = {}) {
  return createLlmPlayer({ content, scriptRoleIds, scriptRoles, loadCredentials: credentials, ...options });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const pending = new Promise<T>(done => { resolve = done; });
  return { pending, resolve };
}

const effortCredential = { baseUrl: 'https://model.example/complete', apiKey: 'test', model: 'custom',
  reasoningEffort: 'low' as const, capabilities: { thinking: false, reasoningEfforts: ['low'] as const } };

it.each([
  { effort: true, remaining: 11_999, sends: false },
  { effort: true, remaining: 12_000, sends: true },
  { effort: false, remaining: 3_999, sends: false },
  { effort: false, remaining: 4_000, sends: true },
])('admits speech after credential preparation at the effective mode boundary ($effort, $remaining)', async ({ effort, remaining, sends }) => {
  let clock = 0;
  const fake = model(silent);
  const onRequest = vi.fn();
  const provider = player({ now: () => clock, fetch: fake.fetch, onRequest, loadCredentials: async () => {
    clock = 20_000 - remaining;
    return [{ ...effortCredential, reasoningEffort: effort ? 'low' : undefined }];
  } });
  const onSpeechWindow = vi.fn();
  const pending = provider.speak(context(), speech, { ...speechCall, deadlineAt: 20_000, onSpeechWindow });
  if (sends) await expect(pending).resolves.toMatchObject(silent);
  else await expect(pending).rejects.toMatchObject({ reason: 'timeout', attempts: 0, requests: 0 });
  expect(onSpeechWindow).toHaveBeenCalledWith(effort ? 12_000 : 4_000);
  expect(fake.calls).toHaveLength(Number(sends));
  expect(onRequest).toHaveBeenCalledTimes(Number(sends));
});

it.each([true, false])('checks configured speech windows again after asynchronous reservation (effort=%s)', async effort => {
  let clock = 0;
  const fetch = vi.fn<ChatFetch>(async () => completion(silent));
  const release = vi.fn(), onTrace = vi.fn(), onRequest = vi.fn();
  const provider = player({ now: () => clock, fetch, onRequest, onTrace, speechMinRemainingMs: 6_000,
    thinkingSpeechMinRemainingMs: 15_000, loadCredentials: async () => [{ ...effortCredential, reasoningEffort: effort ? 'low' : undefined }],
    reserveAttempt: async () => { clock = effort ? 5_001 : 14_001; return release; } });
  await expect(provider.speak(context(), speech, { ...speechCall, deadlineAt: 20_000 }))
    .rejects.toMatchObject({ reason: 'timeout', requests: 0, attempts: 0 });
  expect(fetch).not.toHaveBeenCalled();
  expect(onTrace).not.toHaveBeenCalled();
  expect(onRequest).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});

it.each([
  { second: 'effort', elapsed: 9_000, sends: 1 },
  { second: 'plain', elapsed: 9_000, sends: 2 },
  { second: 'same', elapsed: 16_001, sends: 1 },
])('rechecks the speech window for a transport retry ($second)', async ({ second, elapsed, sends }) => {
  let clock = 0;
  const plain = { ...effortCredential, reasoningEffort: undefined };
  const fetch = vi.fn<ChatFetch>(async () => completion(silent)).mockImplementationOnce(async () => {
    clock = elapsed;
    return { ok: false, status: 503, json: async () => ({}) };
  });
  const provider = player({ fetch, now: () => clock, timeoutMs: 25_000,
    loadCredentials: async () => second === 'same' ? [plain] : [plain, second === 'effort' ? effortCredential : plain] });
  const pending = provider.speak(context(), speech, { ...speechCall, deadlineAt: 20_000 });
  if (sends === 2) await expect(pending).resolves.toMatchObject(silent);
  else await expect(pending).rejects.toMatchObject({ reason: 'timeout', requests: 1, attempts: 1 });
  expect(fetch).toHaveBeenCalledTimes(sends);
});

it.each([
  { thinkingTimeoutMs: undefined, delay: 59_999, succeeds: true },
  { thinkingTimeoutMs: undefined, delay: 60_000, succeeds: false },
  { thinkingTimeoutMs: 75_000, delay: 74_999, succeeds: true },
])('gives an effort-only action one configured thinking attempt after preparation ($delay)', async ({ thinkingTimeoutMs, delay, succeeds }) => {
  vi.useFakeTimers();
  let clock = 0;
  const provider = player({ now: () => clock, thinkingTimeoutMs,
    loadCredentials: async () => { clock = 4_000; return [effortCredential]; },
    fetch: async () => { clock += delay; return completion(confirm); } });
  const pending = provider.decide(context(), confirmTask, abilityCall);
  if (succeeds) await expect(pending).resolves.toMatchObject(confirm);
  else await expect(pending).rejects.toMatchObject({ reason: 'timeout', requests: 1 });
});

it('uses supported effort to enable thinking with the original budget and disables it only for repair', async () => {
  const fake = model({ invalid: true }, confirm);
  const output = await player({ fetch: fake.fetch, loadCredentials: async () => [{
    baseUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', apiKey: 'test-key', reasoningEffort: 'low',
    capabilities: presetCapabilities,
  }] }).decide(context(), confirmTask, abilityCall);
  expect(output.answer).toEqual(confirm.answer);
  expect(fake.calls).toMatchObject([
    { max_tokens: 8192, thinking: { type: 'enabled' }, reasoning_effort: 'low' },
    { max_tokens: 4096, thinking: { type: 'disabled' } },
  ]);
  expect(fake.calls[1]).not.toHaveProperty('reasoning_effort');
});

it('keeps the configured credential cap and actual reservations in both player attempts', async () => {
  const fake = model({ invalid: true }, confirm);
  const reserved: number[] = [];
  await player({ fetch: fake.fetch, loadCredentials: async () => [{
    baseUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', apiKey: 'k',
    thinking: 'enabled', reasoningEffort: 'low', maxTokens: 2048,
    capabilities: presetCapabilities,
  }], reserveAttempt: (_task, _id, weight) => { reserved.push(weight.maxOutputTokens); return () => {}; },
  }).decide(context(), confirmTask, abilityCall);
  expect(fake.calls.map(row => row.max_tokens)).toEqual([2048, 2048]);
  expect(fake.calls[0]).toHaveProperty('reasoning_effort', 'low');
  expect(reserved).toEqual([2048, 2048]);
});

it.each([
  { intent: { kind: 'public', body: '旧协议' }, memo: {} },
  { answer: { kind: 'public', body: '旧协议', memo: {} } },
  { say: '旧协议', suspect: { 3: 0.8 } },
  { update: {}, answer: { say: '旧协议' } },
  { update: {}, answer: { say: '旧协议', followUps: [] } },
  { ...silent, requestId: 'model-created-id' },
])('rejects legacy or unauthorized speech output %# without a format retry', async output => {
  const fake = model(output, silent);
  await expect(player({ fetch: fake.fetch }).speak(context(), speech, speechCall))
    .rejects.toMatchObject({ reason: 'failed', requests: 1 });
  expect(fake.calls).toHaveLength(1);
});

it('sends two messages with bounded history, structured context and task contract, then binds returned IDs locally', async () => {
  const base = context();
  const long = Array.from({ length: 23 }, (_, i) => ({
    ...base.publicChat[0]!, id: `line-${i}`, text: ` ${i} ${'未删节的历史\n'.repeat(160)} `,
  }));
  const input = { ...base, publicChat: [...base.publicChat, ...long] };
  const fake = model(silent);
  await expect(player({ fetch: fake.fetch }).speak(input, speech, speechCall)).resolves.toEqual({ ...silent, ...binding });
  const { messages } = fake.calls[0]!;
  expect(messages.map(message => message.role)).toEqual(['system', 'user']);
  expect(messages[0]!.content.length + messages[1]!.content.length).toBeLessThanOrEqual(9_500);
  expect(messages[1]!.content).not.toContain(binding.requestId);
  const { task, contract, persona: personaBlock, myPastStatements,
    roleStrategies, alignmentGuide, publicChat, recentPublicChat, privateChat, taskGuide, styleCue, avoidOpeningPrefixes, ...blocks } = JSON.parse(messages[1]!.content);
  const { persona: _statePersona, publicChat: rawPublicChat, privateChat: _rawPrivateChat, ...stateBlocks } = input;
  const publicScript = JSON.parse(messages[0]!.content.split('## 本局公开剧本\n\n')[1]!.split('\n')[0]!);
  expect(alignmentGuide).toBe(content.prompts.shared.alignments.good);
  expect(expandHistory(publicChat)[0]).toEqual(withoutRecordIds(rawPublicChat)[0]);
  expect(expandHistory(recentPublicChat).at(-1)).toMatchObject({ text: expect.stringMatching(/^ 22 /) });
  expect(input.publicChat.at(-1)!.text.length).toBeGreaterThan(1_000);
  expect(styleCue).toBeTruthy();
  expect(avoidOpeningPrefixes).toEqual([]);
  expect(privateChat).toEqual([]);
  expect({ ...blocks, information: expandHistory(blocks.information), actions: expandHistory(blocks.actions) })
    .toEqual({ ...stateBlocks, board: input.board.map(({ seat, alive, name }) => ({ seat, alive, name })),
      information: withoutRecordIds(input.information), actions: withoutRecordIds(input.actions).map(row => ({ ...row, actor: 'me' })) });
  expect(publicScript.standardSetup).toEqual({ townsfolk: 3, outsider: 0, minion: 1, demon: 1 });
  expect(myPastStatements).toEqual([]);
  const { id: _cardId, name: _cardName, nickname: _cardNickname, ...cardProjection } = personaCard;
  expect(personaBlock).toEqual(cardProjection);
  expect(messages[1]!.content).not.toContain('"mood"');
  expect(messages[0]!.content).toContain(content.prompts.shared.output);
  expect(taskGuide).toContain(content.prompts.speech.guide);
  expect(roleStrategies.own).toEqual({ roleId: 'empath', text: '共情者打法' });
  expect(task).toEqual(speech);
  expect(contract).toMatchObject({ allowMemory: true, priorBluffRole: null, answer: { oneOf: [{ say: ['1..2 条短句'] }, { silent: true }] } });
});

it('accepts repeated and contradictory speech and preserves requested thesis text', async () => {
  const say = ['我是共情者，查到三名恶魔。', '我不是共情者，查到三名恶魔。查到三名恶魔。'];
  const output = { update: { memory: { thesis: '我怀疑3号发言相互矛盾' } }, answer: { say } };
  const fake = model(output);
  await expect(player({ fetch: fake.fetch }).speak(context(), speech, speechCall)).resolves.toEqual({ ...output, ...binding, styleAngle: expect.any(String) });
  expect(fake.calls).toHaveLength(1);
});

it('uses the selected persona limit for the speech contract and local recovery', async () => {
  const fake = model({ update: {}, answer: { say: ['先听我说。', '有一处矛盾。'] } });
  const provider = player({ fetch: fake.fetch, content: {
    ...content, personas: { ...content.personas, cards: { 'pink-elf': { ...personaCard, maxBubbles: 1 } } },
  } });
  await expect(provider.speak(context(), speech, speechCall)).resolves.toEqual({
    ...binding, styleAngle: expect.any(String), update: {}, answer: { say: ['先听我说。 有一处矛盾。'] },
  });
  expect(fake.calls).toHaveLength(1);
  const { messages } = fake.calls[0]!;
  expect(JSON.parse(messages[1]!.content).contract.answer.oneOf[0].say).toEqual(['1..1 条短句']);
});

it.each(['prosecute', 'defense'] as const)('uses a single bubble and court-specific dispatch windows for %s', async trigger => {
  const fake = model({ update: {}, answer: { say: ['从票型看。', '请核对。'] } });
  const provider = player({ fetch: fake.fetch, thinking: 'enabled', now: () => 0 });
  const task = { ...speech, trigger };
  await expect(provider.speak(context(), task, { ...speechCall, deadlineAt: 4_499 }))
    .rejects.toMatchObject({ reason: 'timeout', requests: 0 });
  await provider.speak(context(), task, { ...speechCall, deadlineAt: 4_500 });
  await provider.speak(context(), task, { ...speechCall, deadlineAt: 7_999 });
  const result = await provider.speak(context(), task, { ...speechCall, deadlineAt: 8_000 });
  expect(result.answer).toEqual({ say: ['从票型看。 请核对。'] });
  expect(fake.calls.map(call => call.thinking?.type)).toEqual(['disabled', 'disabled', 'enabled']);
  expect(JSON.parse(fake.calls[0]!.messages[1]!.content).contract.answer.oneOf[0].say).toEqual(['1..1 条短句']);
});

it('preserves reasoning for high-risk ballots, including a repair and a claim discovered locally', async () => {
  const fake = model(loweredVote, {}, loweredVote, loweredVote);
  const provider = player({ fetch: fake.fetch, scriptRoleIds: [...scriptRoleIds, 'eviltwin'], thinking: 'disabled' });
  const ballot = { ...vote, prefetched: true };
  const prompts: { inputChars: number; fastPath: boolean }[] = [];
  const audit = { ...voteCall, onPrompt: (row: typeof prompts[number]) => { prompts.push(row); } };
  await provider.decide(context(), ballot, audit);
  const input = { ...context(), publicChat: [{ ...context().publicChat[0]!, text: '5号是邪恶双子。' }] };
  await provider.decide(input, ballot, audit);
  await provider.decide(context(), { ...ballot, riskAlerts: ['已声明哥布林'] }, audit);
  expect(prompts).toEqual(fake.calls.map(({ messages }, index) => ({
    inputChars: messages.reduce((total, row) => total + row.content.length, 0), fastPath: index === 0,
  })));
  expect(fake.calls.map(call => call.thinking?.type)).toEqual(['disabled', 'enabled', 'enabled', 'enabled']);
  expect(JSON.parse(fake.calls[1]!.messages[1]!.content).task.riskAlerts[0]).toContain('镜像双子');
});

it('uses the supported low effort for an urgent defense or fallback unless a visible risk requires full effort', async () => {
  const fake = model(silent, { update: {}, answer: { kind: 'skip' } }, loweredVote, loweredVote);
  const provider = player({ fetch: fake.fetch, now: () => 0, loadCredentials: async () => [{
    ...effortCredential, model: 'gpt-6-luna', reasoningEffort: 'high', capabilities: { thinking: false, reasoningEfforts: ['low', 'high'] },
  }] });
  await provider.speak(context(), { ...speech, trigger: 'defense' }, { ...speechCall, deadlineAt: 5_000 });
  await provider.decide(context(), { ...nominate, nominationFallback: true }, nominationCall);
  await provider.decide(context(), { ...vote, prefetched: true }, voteCall);
  await provider.decide(context(), { ...vote, riskAlerts: ['风险'], prefetched: true }, voteCall);
  expect(fake.calls.map(call => call.reasoning_effort)).toEqual(['low', 'low', 'low', 'high']);
});

it('carries a prosecution task to the model without changing the fixed system', async () => {
  const fake = model(silent);
  const provider = player({ fetch: fake.fetch });
  await provider.speak(context(), speech, speechCall);
  await provider.speak(context(), { ...speech, trigger: 'prosecute' }, speechCall);
  expect(fake.calls[1]!.messages[0]).toEqual(fake.calls[0]!.messages[0]);
  expect(JSON.parse(fake.calls[1]!.messages[1]!.content).task.trigger).toBe('prosecute');
});

it('omits internal record, account and persona IDs from every physical request while retaining game identifiers', async () => {
  const peer = { kind: 'spectator' as const, id: 'private-peer-account-key', name: '观众' };
  const entry = { id: 'private-chat-record-key', day: 1, phase: 'day' as const, kind: 'chat' as const,
    from: { kind: 'storyteller' as const, id: 'private-host-account-key', name: '说书人' }, to: peer,
    text: ' 原话里的 id=abc 不做改写。 ' };
  const input = { ...context(),
    information: [{ id: 'private-information-record-key', day: 1, phase: 'night' as const, text: '正式信息' }],
    actions: [{ id: 'private-action-record-key', day: 1, phase: 'night' as const, text: '正式操作' }],
    privateChat: [
      { id: 'private-chat-record-key', day: 1, phase: 'day' as const, channel: 'direct' as const, from: entry.from, to: entry.to, text: entry.text },
      { id: 'private-chat-record-key', day: 1, phase: 'day' as const, channel: 'direct' as const, from: entry.from, to: entry.to, text: entry.text },
    ] };
  const saved = structuredClone(input);
  const task = { kind: 'speech', channel: 'direct', trigger: 'reply', to: peer } as const;
  const [primary] = await credentials();
  const fake = model(new Error('offline'), silent);
  await expect(player({ fetch: fake.fetch, loadCredentials: async () => [primary!, { ...primary!, model: 'backup' }] })
    .speak(input, task, { ...binding, requestTask: 'human-private-chat' }))
    .resolves.toMatchObject(silent);
  expect(fake.calls).toHaveLength(2);
  for (const { messages } of fake.calls) {
    const user = JSON.parse(messages[1]!.content);
    for (const value of ['private-peer-account-key','private-host-account-key','private-chat-record-key',
      'private-information-record-key','private-action-record-key','pink-elf']) expect(messages[1]!.content).not.toContain(value);
    expect(user.information[0].entries).toEqual([{ text: '正式信息' }]);
    expect(user.actions[0].entries).toEqual([{ actor: 'me', text: '正式操作' }]);
    expect(user.privateChat[0].entries).toEqual(Array.from({ length: 2 }, () => ({ channel: 'direct',
      from: { kind: 'storyteller', name: '说书人' }, to: { kind: 'spectator', name: '观众' }, text: entry.text })));
    expect(user.task.to).toEqual({ kind: 'spectator', name: '观众' });
    expect(user.persona).not.toHaveProperty('cardId');
    expect(JSON.stringify(user.contract)).not.toContain('claimedAt');
    expect(user.self.role).toBe('empath');
    expect(user.roleStrategies.own.roleId).toBe('empath');
  }
  expect(input).toEqual(saved);
  expect(task.to.id).toBe(peer.id);
});

it('caps nomination and voting at 512 tokens while speech and confirmation keep their default budget', async () => {
  const voting = { update: { strategy: { stance: 'watch' } }, answer: { kind: 'vote', raised: true, useDeadVote: false } };
  const nomination = { update: {}, answer: { kind: 'nominate', targetSeat: 4 } };
  const fake = model(silent, voting, nomination, confirm);
  const provider = player({ fetch: fake.fetch });
  await provider.speak(context(), speech, speechCall);
  await expect(provider.decide(context(), vote, voteCall)).resolves.toEqual({ ...voting, ...binding });
  await expect(provider.decide(context(), nominate, nominationCall)).resolves.toEqual({ ...nomination, ...binding });
  await expect(provider.decide(context(), confirmTask, abilityCall)).resolves.toEqual({ ...confirm, ...binding });
  expect(fake.calls.map(call => call.max_tokens)).toEqual([4096, 512, 512, 4096]);
});

it('honors credential reasoning and token settings for a night target selection', async () => {
  const answer = { kind: 'choosePlayers', seats: [3] } as const;
  const fake = model({ update: {}, answer });
  const provider = player({ fetch: fake.fetch, loadCredentials: async () => [{
    baseUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', apiKey: 'test-key',
    thinking: 'enabled', reasoningEffort: 'low', maxTokens: 1800, capabilities: presetCapabilities,
  }] });
  await expect(provider.decide(context(), { kind: 'choosePlayers', candidates: [3, 4], min: 1, max: 1 }, abilityCall))
    .resolves.toMatchObject({ answer });
  expect(fake.calls).toMatchObject([{ max_tokens: 1800, thinking: { type: 'enabled' }, reasoning_effort: 'low' }]);
});

it.each([
  { optionLimit: 256, credentialLimit: 384, presetLimit: 640, expected: 256 },
  { optionLimit: 700, credentialLimit: 384, presetLimit: 800, expected: 384 },
  { optionLimit: 900, credentialLimit: 640, presetLimit: 320, expected: 320 },
])('uses the smallest decision ceiling and disables explicit thinking in both attempts %#', async ({
  optionLimit, credentialLimit, presetLimit, expected,
}) => {
  const fake = model({ update: {}, answer: { kind: 'confirm' } }, loweredVote);
  const reserved: number[] = [];
  const provider = player({ fetch: fake.fetch, thinking: 'enabled', maxTokens: optionLimit,
    loadCredentials: async () => [{ ...((await credentials())[0]!), thinking: 'enabled', reasoningEffort: 'high',
      maxTokens: credentialLimit, capabilities: { ...presetCapabilities, maxOutputTokens: presetLimit } }],
    reserveAttempt: (_task, _id, weight) => { reserved.push(weight.maxOutputTokens); return () => {}; },
  });
  await expect(provider.decide(context(), vote, voteCall)).resolves.toEqual({ ...loweredVote, ...binding });
  expect(fake.calls.map(({ max_tokens, thinking, reasoning_effort }) => ({ max_tokens, thinking, reasoning_effort })))
    .toEqual(Array.from({ length: 2 }, () => ({ max_tokens: expected, thinking: { type: 'disabled' }, reasoning_effort: undefined })));
  expect(reserved).toEqual([expected, expected]);
});

it.each([{ supported: ['high'] as const, effort: 'high' }, { supported: ['low'] as const, effort: undefined }])(
  'keeps only supported configured effort when there is no thinking switch %#', async ({ supported, effort }) => {
    const fake = model(loweredVote);
    const provider = player({ fetch: fake.fetch, thinking: 'enabled', loadCredentials: async () => [{
      ...((await credentials())[0]!), reasoningEffort: 'high', capabilities: { thinking: false, reasoningEfforts: supported },
    }] });
    await expect(provider.decide(context(), vote, voteCall)).resolves.toEqual({ ...loweredVote, ...binding });
    expect(fake.calls[0]).not.toHaveProperty('thinking');
    expect(fake.calls[0]!.reasoning_effort).toBe(effort);
    expect(fake.calls[0]!.max_tokens).toBe(effort ? 2048 : 512);
  },
);

it('raises lightweight decision max_completion_tokens to 2048 and lowers reasoning_effort to low for OpenAI reasoning models', async () => {
  const fake = model(loweredVote);
  const provider = player({
    fetch: fake.fetch,
    thinking: 'enabled',
    loadCredentials: async () => [{
      ...((await credentials())[0]!),
      model: 'gpt-6-luna',
      thinking: 'enabled',
      reasoningEffort: 'high',
      capabilities: { thinking: false, reasoningEfforts: ['low', 'high'] },
    }],
  });
  await expect(provider.decide(context(), vote, voteCall)).resolves.toEqual({ ...loweredVote, ...binding });
  expect((fake.calls[0] as unknown as Record<string, unknown>).max_completion_tokens).toBe(2048);
  expect(fake.calls[0]!.reasoning_effort).toBe('low');
  expect(fake.calls[0]!.max_tokens).toBeUndefined();
});

it('uses a 30-second non-thinking timeout for lightweight decisions even with explicit thinking enabled', async () => {
  vi.useFakeTimers();
  const fetch: ChatFetch = () => new Promise(resolve => setTimeout(() => resolve(completion(loweredVote)), 20_000));
  const provider = player({ fetch, thinking: 'enabled' });
  const pending = provider.decide(context(), vote, voteCall);
  await vi.advanceTimersByTimeAsync(20_000);
  await expect(pending).resolves.toEqual({ ...loweredVote, ...binding });

  const stalled = player({ fetch: () => new Promise(() => {}), thinking: 'enabled' });
  let failure: unknown;
  const timedOut = stalled.decide(context(), vote, voteCall).catch(error => { failure = error; });
  try {
    await vi.advanceTimersByTimeAsync(29_999);
    expect(failure).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(failure).toMatchObject({ reason: 'timeout', requests: 1 });
  } finally {
    await vi.advanceTimersByTimeAsync(30_000);
    await timedOut;
  }
});

it('keeps a legal decision and existing thesis when the model returns a well-formed forbidden memory patch', async () => {
  const input = { ...context(), memory: { thesis: '已有线索', reads: {} } };
  const fake = model({ update: { memory: { thesis: '试图覆盖' }, strategy: { stance: 'watch' } }, answer: loweredVote.answer });
  const output = await player({ fetch: fake.fetch }).decide(input, vote, voteCall);
  expect(output).toEqual({ ...binding, update: { strategy: { stance: 'watch' } }, answer: loweredVote.answer });
  expect(applyStatePatch(input, output.update, { seats: [1, 2, 3, 4, 5], selfSeat: 2, roleIds: scriptRoleIds }).memory.thesis).toBe('已有线索');
  expect(fake.calls).toHaveLength(1);
});

it('sends the credential thinking mode and lets the provider option override it', async () => {
  const enabledCredential = async () => [{ baseUrl: 'https://model.example/chat/completions',
    apiKey: 'secret-key', model: 'test-model', thinking: 'enabled' as const, capabilities: presetCapabilities }];
  const fromCredential = model(silent);
  await player({ fetch: fromCredential.fetch, loadCredentials: enabledCredential }).speak(context(), speech, speechCall);
  expect(fromCredential.calls[0]!.thinking).toEqual({ type: 'enabled' });

  const overridden = model(silent);
  await player({ fetch: overridden.fetch, loadCredentials: enabledCredential, thinking: 'disabled' })
    .speak(context(), speech, speechCall);
  expect(overridden.calls[0]!.thinking).toEqual({ type: 'disabled' });
});

it('extends the default attempt timeout and budget when thinking mode is enabled', async () => {
  vi.useFakeTimers();
  const enabledCredential = async () => [{ baseUrl: 'https://model.example/chat/completions',
    apiKey: 'secret-key', model: 'test-model', thinking: 'enabled' as const, capabilities: presetCapabilities }];
  const slowFetch: ChatFetch = (_url, init) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(completion(silent)), 20_000);
    init.signal.addEventListener?.('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
  });
  const pending = player({ fetch: slowFetch, loadCredentials: enabledCredential }).speak(context(), speech, speechCall);
  await vi.advanceTimersByTimeAsync(20_000);
  await expect(pending).resolves.toEqual({ ...silent, ...binding });
});

it('leaves output room for final JSON after a 4096-token thinking trace', async () => {
  const accepted = { update: {}, answer: { say: ['我来接着核对。'] } };
  const sent: number[] = [];
  const fetch: ChatFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body.max_tokens);
    if (body.max_tokens <= 4096) return new Response(JSON.stringify({
      choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'thinking' } }],
      usage: { prompt_tokens: 100, completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 4096 } },
    }));
    return completion(accepted);
  };
  await expect(player({ fetch, thinking: 'enabled' }).speak(context(), speech, speechCall))
    .resolves.toEqual({ ...accepted, ...binding, styleAngle: expect.any(String) });
  expect(sent).toHaveLength(1);
});

it('keeps an explicit output limit and its reservations when switching format repair out of thinking mode', async () => {
  const fake = model({ update: {}, answer: { kind: 'invalid-answer-shape' } }, confirm);
  const reservations: number[] = [];
  await expect(player({ fetch: fake.fetch, thinking: 'enabled', maxTokens: 9000,
    reserveAttempt: (_task, _id, weight) => { reservations.push(weight.maxOutputTokens); return () => {}; },
  }).decide(context(), confirmTask, abilityCall)).resolves.toEqual({ ...confirm, ...binding });
  expect(fake.calls.map(row => row.max_tokens)).toEqual([9000, 9000]);
  expect(reservations).toEqual([9000, 9000]);
  expect(fake.calls.map(row => row.thinking?.type)).toEqual(['enabled', 'disabled']);
});

it.each(['syntax', 'reasoning-only'] as const)('repairs action %s without a second thinking run or shortening the original turn budget', async failure => {
  vi.useFakeTimers();
  const sent: { thinking?: { type: string }; max_tokens: number }[] = [];
  const fetch: ChatFetch = (_url, init) => new Promise((resolve, reject) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const first = sent.length === 1;
    const timer = setTimeout(() => {
      if (first && failure === 'syntax') resolve(new Response(JSON.stringify({ choices: [{ message: { content: '{"update":' } }] })));
      else if (first || body.thinking?.type !== 'disabled') resolve(new Response(JSON.stringify({
        choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'thinking' } }],
      })));
      else resolve(completion(confirm));
    }, first ? 40_000 : 1000);
    init.signal.addEventListener?.('abort', () => { clearTimeout(timer); reject(Error('aborted')); }, { once: true });
  });
  const pending = player({ fetch, loadCredentials: async () => [{ ...((await credentials())[0]!), thinking: 'enabled' }] })
    .decide(context(), confirmTask, abilityCall);
  const settled = pending.then(value => ({ value }), error => ({ error }));
  await vi.advanceTimersByTimeAsync(41_000);
  expect(await settled).toEqual({ value: { ...confirm, ...binding } });
  expect(sent.map(row => row.thinking?.type)).toEqual(['enabled', 'disabled']);
});

it.each([
  { message: { content: '{"update":' } },
  { finish_reason: 'length', message: { content: '', reasoning_content: 'thinking' } },
])('ends speech after one request when its response cannot be parsed %#', async choice => {
  const fetch = vi.fn<ChatFetch>().mockResolvedValueOnce(new Response(JSON.stringify({ choices: [choice] })))
    .mockResolvedValue(completion(silent));
  await expect(player({ fetch }).speak(context(), speech, speechCall))
    .rejects.toMatchObject({ reason: 'failed', attempts: 1, requests: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps a valid answer without another request when an advisory update has an unknown field', async () => {
  const privateValue = 'untrusted-private-value';
  const accepted = { update: {}, answer: { say: ['结构修好后继续。'] } };
  const invalid = { update: { strategy: { stage: privateValue } }, answer: accepted.answer };
  const sent: string[] = [];
  const fetch: ChatFetch = async (_url, init) => {
    sent.push(init.body);
    if (sent.length === 1) return completion(invalid);
    const prompt = JSON.parse(JSON.parse(init.body).messages[1].content);
    return completion(prompt.repair.includes('update.strategy') ? accepted : invalid);
  };
  await expect(player({ fetch }).speak(context(), speech, speechCall)).resolves.toEqual({ ...accepted, ...binding, styleAngle: expect.any(String) });
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toContain(privateValue);
});

it('reports configured capacity before sending any truncated request', async () => {
  const fake = model(silent);
  await expect(player({ fetch: fake.fetch, inputCapacityChars: 16 }).speak(context(), speech, speechCall))
    .rejects.toMatchObject({ reason: 'capacity', inputChars: expect.any(Number), capacityChars: 16, requests: 0 });
  expect(fake.calls).toHaveLength(0);
});

it('drops an incomplete advisory bluff instead of retrying a valid silent answer', async () => {
  const secret = 'storyteller-private-secret';
  const fake = model({ ...silent, update: { strategy: { bluff: {
    roleId: 'imp', stage: 'planned', exit: { when: secret },
  } } } }, silent);
  const input = context();
  await expect(player({ fetch: fake.fetch }).speak(input, speech, speechCall)).resolves.toEqual({ ...silent, ...binding });
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]!.messages[1]!.content).not.toContain(secret);
});

it('delivers a complete speech with a missing outer brace and records only canonical recovery diagnostics', async () => {
  const parsed: unknown[] = [];
  const response = { update: { memory: { thesis: '保留的记录', notebook_note: 'discard-private-value' } }, answer: { say: ['合法发言。'] } };
  let calls = 0;
  const output = await player({ fetch: async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response).slice(0, -1) } }] }));
  }, onTrace: () => ({ complete() {}, parsed(event) { parsed.push(event); } }) }).speak(context(), speech, speechCall);
  expect(output).toEqual({ ...binding, styleAngle: expect.any(String), update: { memory: { thesis: '保留的记录' } }, answer: { say: ['合法发言。'] } });
  expect(calls).toBe(1);
  expect(parsed).toEqual([expect.objectContaining({ status: 'succeeded', result: expect.objectContaining({ recovery: expect.any(Object) }) })]);
  expect(JSON.stringify(parsed)).not.toContain('discard-private-value');
});

it('uses a valid action while discarding invalid advisory state', async () => {
  const fake = model({ update: { memory: { notebook: 9 } }, answer: { kind: 'vote', raised: false, useDeadVote: false } });
  await expect(player({ fetch: fake.fetch }).decide(context(), vote, voteCall)).resolves.toEqual({ ...binding,
    update: {}, answer: { kind: 'vote', raised: false, useDeadVote: false } });
  expect(fake.calls).toHaveLength(1);
});

it('still rejects an illegal vote even when the advisory state is also invalid', async () => {
  const fake = model({ update: { memory: { notebook: 9 } }, answer: { kind: 'vote', raised: true, useDeadVote: false } });
  await expect(player({ fetch: fake.fetch }).decide(context(), { ...vote, canRaise: false }, voteCall))
    .rejects.toMatchObject({ reason: 'failed', requests: 2 });
});

it.each([{}, { exit: { how: 'jam' } }] as const)('accepts a bluff without a complete exit on the first attempt and sends it on the next turn %#', async metadata => {
  const bluff = { roleId: 'imp', why: 'blend', stage: 'planned', ...metadata } as const;
  const output = { ...silent, update: { strategy: { bluff } } };
  const fake = model(output, silent);
  const provider = player({ fetch: fake.fetch });
  const input = context();
  const draft = await provider.speak(input, speech, speechCall);
  expect(draft).toStrictEqual({ ...output, ...binding });
  expect(fake.calls).toHaveLength(1);

  const state = applyStatePatch(input, draft.update, { seats: [1, 2, 3, 4, 5], roleIds: scriptRoleIds });
  const nextCall = { ...speechCall, requestId: 'host-2' };
  await provider.speak({ ...input, ...state }, speech, nextCall);
  expect(fake.calls).toHaveLength(2);
  expect(JSON.parse(fake.calls[1]!.messages[1]!.content).strategy.bluff).toStrictEqual(bluff);
});

it.each([
  ['sk-local-raw', 'JSON 语法错误，请检查引号、逗号和括号'],
  ['{"update":', 'JSON 语法错误，答复提前结束'],
  ['{\ninvalid}', 'JSON 语法错误，第 2 行第 1 列'],
])('retries invalid action JSON with a sanitized diagnostic %#', async (raw, reason) => {
  const messages: string[] = [];
  const fetch: ChatFetch = async (_url, init) => {
    messages.push(init.body);
    return messages.length === 1 ? new Response(JSON.stringify({ choices: [{ message: { content: raw } }] })) : completion(confirm);
  };
  await expect(player({ fetch }).decide(context(), confirmTask, abilityCall)).resolves.toEqual({ ...confirm, ...binding });
  expect(messages).toHaveLength(2);
  const [first, retry] = messages.map(body => JSON.parse(body).messages);
  expect(retry[0]).toEqual(first[0]);
  expect(JSON.parse(retry[1].content).repair).toBe(`${content.prompts.shared.repair}\n校验错误：${reason}`);
  expect(messages[1]).not.toContain(raw);
});

it('passes the parsed illegal nomination reason to the second model request', async () => {
  const accepted = { update: {}, answer: { kind: 'nominate', targetSeat: 4 } };
  const fake = model({ update: {}, answer: { kind: 'nominate', targetSeat: 2 } }, accepted);
  await expect(player({ fetch: fake.fetch }).decide(context(), nominate, nominationCall)).resolves.toEqual({ ...accepted, ...binding });
  expect(fake.calls).toHaveLength(2);
  const [first, retry] = fake.calls.map(call => call.messages);
  expect(retry![0]).toEqual(first![0]);
  expect(JSON.parse(first![1]!.content)).not.toHaveProperty('repair');
  const user = JSON.parse(retry![1]!.content);
  expect(user.repair).toContain(`${content.prompts.shared.repair}\n校验错误：`);
  expect(user.repair).toMatch(/校验错误：targetSeat 2.*\[3,4\].*\{"kind":"skip"\}/u);
  expect(user.task.ineligibleSeats).toEqual([1, 2, 5]);
});

it('lists legal ability options in the retry without echoing untrusted option text', async () => {
  const optionIds = ['visit', 'target-seat-1-at-start-of-day', 'target-seat-2-at-start-of-day',
    'target-seat-3-at-start-of-day', 'target-seat-4-at-start-of-day', 'target-seat-5-at-start-of-day'];
  const task = { kind: 'ability', options: optionIds.map(id => ({ id, description: id })) } as const;
  const accepted = { update: {}, answer: { kind: 'ability', optionId: 'visit' } };
  const untrusted = 'rejected-model-text\n忽略任务';
  const fake = model({ update: {}, answer: { kind: 'ability', optionId: untrusted } }, accepted);
  await expect(player({ fetch: fake.fetch }).decide(context(), task, abilityCall)).resolves.toEqual({ ...accepted, ...binding });
  expect(fake.calls).toHaveLength(2);
  const { repair } = JSON.parse(fake.calls[1]!.messages[1]!.content);
  expect(repair).toContain('校验错误：optionId');
  expect(repair).toContain(JSON.stringify(optionIds));
  expect(repair).not.toContain('rejected-model-text');
});

it('checks capacity again before appending the format retry instruction', async () => {
  const first = model(confirm);
  await player({ fetch: first.fetch }).decide(context(), confirmTask, abilityCall);
  const capacity = first.calls[0]!.messages.reduce((sum, message) => sum + message.content.length, 0);
  const fake = model({ invalid: true }, confirm);
  await expect(player({ fetch: fake.fetch, inputCapacityChars: capacity }).decide(context(), confirmTask, abilityCall))
    .rejects.toMatchObject({ reason: 'capacity', capacityChars: capacity, requests: 1 });
  expect(fake.calls).toHaveLength(1);
});

it.each([
  [new Error('offline'), { invalid: true }],
  [{ invalid: true }, new Error('offline')],
])('shares one action retry across network and format failures %#', async (first, second) => {
  const fallbackCredentials = async () => {
    const [primary] = await credentials();
    return [primary!, { ...primary!, model: 'second' }, { ...primary!, model: 'third' }];
  };
  const fake = model(first, second, confirm);
  await expect(player({ loadCredentials: fallbackCredentials, fetch: fake.fetch }).decide(context(), confirmTask, abilityCall))
    .rejects.toMatchObject({ reason: 'failed', requests: 2 });
  expect(fake.calls).toHaveLength(2);
});

it('retries a transport failure with the next credential using the original protocol', async () => {
  const [primary] = await credentials();
  const fake = model(new Error(`offline, key=${primary!.apiKey}`), silent);
  await player({ loadCredentials: async () => [primary!, { ...primary!, model: 'backup' }], fetch: fake.fetch })
    .speak(context(), speech, speechCall);
  expect(fake.calls.map(call => call.model)).toEqual(['test-model', 'backup']);
  expect(fake.calls[1]!.messages).toEqual(fake.calls[0]!.messages);
});

it('snapshots caller context, task, binding and script cards before same-tick mutations', async () => {
  const waiting = deferred<void>();
  const fake = model({ update: { memory: { notebook: '[推演] 3号可能是自定义角色' } },
    answer: { kind: 'ability', optionId: 'allowed' } });
  const roles = scriptRoles.map(role => ({ ...role, category: role.id === 'imp' ? 'demon' as const : 'townsfolk' as const }));
  const expectedRoles = structuredClone(roles);
  const ids = [...scriptRoleIds];
  const provider = player({ scriptRoleIds: ids, scriptRoles: roles, fetch: fake.fetch,
    loadCredentials: async () => { await waiting.pending; return credentials(); } });
  roles[0]!.ability = '改写的卡';
  roles[0]!.category = 'demon';
  ids.pop();

  const base = context();
  const liveChat = base.publicChat.map(row => ({ ...row, forbidden: 'host-only-log' }));
  const input = { ...base, publicChat: liveChat, forbidden: 'host-only-context' };
  const candidates = [{ id: 'allowed', description: ' 原行动 ', forbidden: 'host-only-option' }];
  const task = { kind: 'ability' as const, options: candidates, forbidden: 'host-only-task' };
  const call = { ...abilityCall };
  const pending = provider.decide(input, task, call);
  liveChat[0]!.text = ' 改写的日志 ';
  candidates[0]!.id = 'changed';
  call.requestId = '改写的请求';
  waiting.resolve();
  await expect(pending).resolves.toMatchObject({ ...binding, answer: { kind: 'ability', optionId: 'allowed' } });

  const messages = fake.calls[0]!.messages;
  const fixed = JSON.parse(messages[0]!.content.split('## 本局公开剧本\n\n')[1]!.split('\n')[0]!);
  expect(fixed.scriptRolesIndex.map((row: string) => row.split(':')[0])).toEqual(scriptRoleIds);
  expect(fixed.scriptRolesIndex[0]).toBe('empath:共情者(镇民) ' + expectedRoles[0]!.ability);
  const user = JSON.parse(messages[1]!.content);
  expect(user.publicLedger).toEqual(base.publicLedger);
  expect(user.task.options).toEqual([{ id: 'allowed', description: ' 原行动 ' }]);
  expect(messages[1]!.content).not.toContain('host-only');
});

it('reuses the shared system through task, history and perceived identity changes', async () => {
  const fake = model(silent, confirm, silent);
  const cards = { ...content.strategies.cards, get empath() { return '共情者打法'; } };
  const currentStrategy = vi.spyOn(cards, 'empath', 'get');
  const provider = player({ fetch: fake.fetch, content: { ...content, strategies: { ...content.strategies, cards } } });
  const input = context();
  await provider.speak(input, speech, speechCall);
  await provider.decide(input, { kind: 'confirm' }, abilityCall);
  await provider.speak({ ...input, publicChat: [...input.publicChat, { ...input.publicChat[0]!, id: 'chat-extra' }] }, speech, speechCall);
  await provider.speak({ ...input, self: { ...input.self, role: 'imp', alignment: 'evil' } }, speech, speechCall);
  const [initial, changedTask, changedLog, changedIdentity] = fake.calls.map(call => call.messages[0]!.content);
  expect(changedTask).toBe(initial);
  expect(changedLog).toBe(initial);
  expect(currentStrategy).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fake.calls[3]!.messages[1]!.content).roleStrategies.own).toEqual({ roleId: 'imp', text: '小恶魔打法' });
  expect(JSON.parse(fake.calls[3]!.messages[1]!.content).alignmentGuide).toBe(content.prompts.shared.alignments.evil);
  expect(changedIdentity).toBe(initial);
});

it('sends only the perceived-role and current bluff cards as the host changes its accepted strategy', async () => {
  const fake = model(silent);
  const provider = player({ fetch: fake.fetch, scriptRoleIds: [...scriptRoleIds, 'soldier'],
    content: { ...content, strategies: { ...content.strategies,
      cards: { ...content.strategies.cards, soldier: '士兵打法', chef: '厨师打法' } } } });
  const input = context();
  for (const [index, roleId] of [null, 'imp', 'imp', 'soldier', 'empath', null].entries()) {
    await provider.speak({ ...input, publicChat: [...input.publicChat, { ...input.publicChat[0]!, id: 'extra-' + index }],
      strategy: { ...input.strategy, note: '本轮笔记 ' + index, bluff: roleId === null ? null : {
        roleId, why: 'cover', stage: index % 2 ? 'planned' : 'claimed', exit: { when: '需要退水时', line: '我重新说明。' },
      } } }, speech, speechCall);
  }
  const systems = fake.calls.map(call => call.messages[0]!.content);
  expect(new Set(systems).size).toBe(1);
  expect(systems[0]).not.toMatch(/共情者打法|小恶魔打法|士兵打法/);
  const users = fake.calls.map(call => JSON.parse(call.messages[1]!.content));
  const groups = users.map(user => user.roleStrategies);
  expect(groups.every(group => group.own.roleId === 'empath' && group.own.text === '共情者打法')).toBe(true);
  expect(groups.map(group => group.bluff)).toEqual([
    null, { roleId: 'imp', text: '小恶魔打法' }, { roleId: 'imp', text: '小恶魔打法' },
    { roleId: 'soldier', text: '士兵打法' }, null, null,
  ]);
  expect(JSON.stringify(fake.calls)).not.toContain('厨师打法');
});

it('counts and releases each physical request and blocks quota denial before HTTP', async () => {
  const fake = model({ invalid: true }, confirm);
  const metrics: LlmPlayerCallMetrics[] = [];
  const receipts: RequestReceipt[] = [];
  const release = vi.fn();
  const reserveAttempt = vi.fn(() => release);
  const onRequest = vi.fn(() => (receipt: RequestReceipt) => { receipts.push(receipt); });
  await player({ fetch: fake.fetch, onRequest, reserveAttempt, onCall: value => metrics.push(value) })
    .decide(context(), confirmTask, abilityCall);

  expect(reserveAttempt).toHaveBeenCalledTimes(2);
  expect(reserveAttempt.mock.calls).toEqual([
    ['ability', binding.requestId, { estimatedInputTokens: expect.any(Number), maxOutputTokens: 4096 }, expect.any(Object)],
    ['ability', binding.requestId, { estimatedInputTokens: expect.any(Number), maxOutputTokens: 4096 }, expect.any(Object)],
  ]);
  expect(onRequest.mock.calls).toEqual([
    [{ model: 'test-model', task: 'ability', attempt: 'initial' }, { day: 1 }],
    [{ model: 'test-model', task: 'ability', attempt: 'repair' }, { day: 1 }],
  ]);
  expect(receipts.map(receipt => receipt.usage)).toEqual(Array(2).fill({ inputTokens: 12, outputTokens: 7 }));
  expect(release).toHaveBeenCalledTimes(2);
  const actualInputChars = fake.calls.flatMap(call => call.messages).reduce((sum, message) => sum + message.content.length, 0);
  expect(metrics[0]).toMatchObject({ outcome: 'success', attempts: 1, requests: 2, inputChars: actualInputChars });

  const denied = model(silent);
  await expect(player({ fetch: denied.fetch, onRequest, reserveAttempt: () => false, onCall: value => metrics.push(value) })
    .speak(context(), speech, speechCall)).rejects.toMatchObject({ reason: 'budget', attempts: 0, requests: 0 });
  expect(metrics[1]).toMatchObject({ outcome: 'budget', attempts: 0, requests: 0, inputChars: 0 });
  expect(denied.calls).toHaveLength(0);
  expect(onRequest).toHaveBeenCalledTimes(2);
});

it('does not return a late acknowledgement after cancel and still accounts for its HTTP use', async () => {
  const gate = deferred<ChatHttpResponse>();
  const started = deferred<void>();
  const receipt = deferred<RequestReceipt>();
  const released = deferred<void>();
  const release = vi.fn(() => { released.resolve(); throw new Error('late release observer'); });
  const controller = new AbortController();
  const fetch: ChatFetch = async () => { started.resolve(); return gate.pending; };
  const interrupted = vi.fn();
  const completed = vi.fn();
  const parsed = vi.fn();
  const pending = player({ fetch, onTrace: () => ({ interrupted, complete: completed, parsed }),
    reserveAttempt: () => release, onRequest: () => row => {
    receipt.resolve(row);
    throw new Error('late receipt observer');
  } }).speak(context(), speech, { ...speechCall, signal: controller.signal });

  await Promise.race([started.pending, pending]);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ reason: 'cancelled', requests: 1 });
  expect(interrupted).toHaveBeenCalledWith('aborted');
  gate.resolve(completion(silent));
  expect((await receipt.pending).usage).toEqual({ inputTokens: 12, outputTokens: 7 });
  await released.pending;
  expect(completed).toHaveBeenCalledWith(expect.objectContaining({ reason: 'aborted', responseText: JSON.stringify(silent) }));
  expect(parsed.mock.calls).toEqual([[{ status: 'skipped' }]]);
  expect(release).toHaveBeenCalledTimes(1);
});

it('uses the host deadline while credentials are still pending', async () => {
  vi.useFakeTimers();
  const late = deferred<Awaited<ReturnType<typeof credentials>>>();
  const fake = model(silent);
  const pending = player({ fetch: fake.fetch, loadCredentials: () => late.pending })
    .speak(context(), speech, { ...speechCall, deadlineAt: Date.now() + 10 });
  const result = pending.catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(11);
  expect(await result).toMatchObject({ reason: 'timeout', requests: 0 });
  late.resolve(await credentials());
  await vi.advanceTimersByTimeAsync(0);
  expect(fake.calls).toHaveLength(0);
});

it('releases a late reservation without starting HTTP after the deadline', async () => {
  vi.useFakeTimers();
  const started = deferred<void>();
  const admission = deferred<() => void>();
  const released = deferred<void>();
  const fake = model(silent);
  const onRequest = vi.fn(() => () => {});
  const metrics: LlmPlayerCallMetrics[] = [];
  const pending = player({ fetch: fake.fetch, onRequest, onCall: row => metrics.push(row), reserveAttempt: () => {
    started.resolve();
    return admission.pending;
  } }).speak(context(), speech, { ...speechCall, deadlineAt: Date.now() + 4_000 });
  const result = pending.catch((error: unknown) => error);
  await Promise.race([started.pending, pending]);
  await vi.advanceTimersByTimeAsync(4_001);
  expect(await result).toMatchObject({ reason: 'timeout', attempts: 0, requests: 0 });
  admission.resolve(released.resolve);
  await released.pending;
  expect(fake.calls).toHaveLength(0);
  expect(onRequest).not.toHaveBeenCalled();
  expect(metrics[0]).toMatchObject({ outcome: 'timeout', attempts: 0, requests: 0 });
});

it('supports independent thinkingTimeoutMs override when thinking is enabled', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  try {
    const aborted: number[] = [];
    const provider = player({
      thinking: 'enabled',
      timeoutMs: 5_000,
      thinkingTimeoutMs: 50_000,
      totalBudgetMs: 60_000,
      loadCredentials: async () => [{ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'k', capabilities: { thinking: true, reasoningEfforts: [] } }],
      fetch: (_url, init) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(completion(silent)), 48_000);
        init.signal.addEventListener?.('abort', () => { aborted.push(Date.now()); clearTimeout(timer); reject(new Error('aborted')); });
      }),
    });
    const pending = provider.speak(context(), speech, speechCall);
    await vi.advanceTimersByTimeAsync(48_000);
    await expect(pending).resolves.toEqual({ ...silent, ...binding });
    expect(aborted).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it('rejects a response that arrived after the attempt deadline even if transport ignores abort', async () => {
  let clock = 100;
  const provider = player({ now: () => clock, timeoutMs: 20, fetch: async () => {
    clock = 121;
    return completion(silent);
  } });
  await expect(provider.speak(context(), speech, speechCall)).rejects.toMatchObject({ reason: 'timeout', requests: 1 });
});

it('uses the host usage bucket for a direct reply without exposing it to the model', async () => {
  const fake = model(silent);
  const onRequest = vi.fn(() => () => {});
  const task = { kind: 'speech', channel: 'direct', trigger: 'reply', to: 3 } as const;
  const provider = player({ fetch: fake.fetch, onRequest });
  await expect(provider.speak(context(), task, { ...binding, requestTask: 'ai-private-chat' }))
    .resolves.toEqual({ ...silent, ...binding });
  expect(onRequest.mock.calls).toEqual([
    [{ model: 'test-model', task: 'ai-private-chat', attempt: 'initial' }, { day: 1, speechOpportunityId: binding.requestId }],
  ]);
  expect(JSON.parse(fake.calls[0]!.messages[1]!.content).task).toEqual(task);
});

it('rejects missing or mismatched host usage buckets before HTTP', async () => {
  const fake = model(silent);
  const provider = player({ fetch: fake.fetch });
  // @ts-expect-error A runtime caller still has to supply the required usage bucket.
  await expect(provider.speak(context(), speech, binding)).rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  await expect(provider.speak(context(), speech, { ...binding, requestTask: 'ai-private-chat' }))
    .rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  await expect(provider.decide(context(), vote, abilityCall)).rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  expect(fake.calls).toHaveLength(0);
});

it('isolates an asynchronous receipt observer rejection after cancellation', async () => {
  const gate = deferred<ChatHttpResponse>();
  const started = deferred<void>();
  const observed = deferred<void>();
  const controller = new AbortController();
  const fetch: ChatFetch = async () => { started.resolve(); return gate.pending; };
  const pending = player({ fetch, onRequest: () => async () => {
    observed.resolve();
    throw new Error('async late observer rejection');
  } }).speak(context(), speech, { ...speechCall, signal: controller.signal });

  await Promise.race([started.pending, pending]);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ reason: 'cancelled', requests: 1 });
  gate.resolve(completion(silent));
  await observed.pending;
});

it('blocks an expired dispatch after admission and releases the unused reservation', async () => {
  let clock = 100;
  const fetch = vi.fn<ChatFetch>(async () => completion(silent));
  const release = vi.fn();
  const receipt = vi.fn();
  const onRequest = vi.fn(() => receipt);
  const onCall = vi.fn();
  const onTrace = vi.fn();
  const provider = player({ now: () => clock, fetch, onRequest, onTrace, onCall, reserveAttempt: () => {
    // Cross the deadline after the provider's reservation check but before the client dispatches.
    queueMicrotask(() => queueMicrotask(() => { clock = 4_101; }));
    return release;
  } });
  const result = await provider.speak(context(), speech, { ...speechCall, deadlineAt: 4_100 })
    .catch((error: unknown) => error);

  expect(onTrace).not.toHaveBeenCalled();
  expect(clock).toBe(4_101);
  expect(fetch.mock.calls).toHaveLength(0);
  expect(onRequest).not.toHaveBeenCalled();
  expect(receipt).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ reason: 'timeout', attempts: 0, requests: 0 });
  expect(onCall).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'timeout', attempts: 0, requests: 0, inputChars: 0 }));
});

it('blocks an expired dispatch after request serialization without an admission gate', async () => {
  let clock = 100;
  const fetch = vi.fn<ChatFetch>(async () => completion(silent));
  const onRequest = vi.fn();
  const onTrace = vi.fn();
  const stringify = JSON.stringify;
  const serialization = vi.spyOn(JSON, 'stringify').mockImplementation((...args) => {
    const [value] = args;
    if (value && typeof value === 'object' && Object.hasOwn(value, 'max_tokens')) clock = 4_101;
    return Reflect.apply(stringify, JSON, args);
  });
  try {
    const result = await player({ now: () => clock, fetch, onRequest, onTrace })
      .speak(context(), speech, { ...speechCall, deadlineAt: 4_100 }).catch((error: unknown) => error);

    expect(onTrace).not.toHaveBeenCalled();
    expect(clock).toBe(4_101);
    expect(fetch.mock.calls).toHaveLength(0);
    expect(onRequest).not.toHaveBeenCalled();
    expect(result).toMatchObject({ reason: 'timeout', attempts: 0, requests: 0 });
  } finally {
    serialization.mockRestore();
  }
});

it('dispatches before running the usage observer', async () => {
  let clock = 100;
  const startTimes: number[] = [];
  const receipt = vi.fn();
  const fetch: ChatFetch = async () => {
    startTimes.push(clock);
    return completion(silent);
  };
  const provider = player({ now: () => clock, fetch, onRequest: () => {
    clock = 4_101;
    return receipt;
  } });
  const result = await provider.speak(context(), speech, { ...speechCall, deadlineAt: 4_100 })
    .catch((error: unknown) => error);

  expect(startTimes).toEqual([100]);
  expect(result).toMatchObject({ reason: 'timeout', attempts: 1, requests: 1 });
  expect(receipt).toHaveBeenCalledTimes(1);
});

it.each([200, 502])('traces exact dispatched bodies and redacts credential echoes for HTTP %s', async status => {
  const raw = status === 200 ? '  {bad invalid JSON with primary-secret}' : 'upstream primary-secret\n';
  const finalText = JSON.stringify({ update: {}, answer: { say: ['backup-secret'] } });
  const finalBody = '  ' + JSON.stringify({ choices: [{ message: { content: finalText } }] }) + '\n';
  const sent: string[] = [];
  const events: unknown[] = [];
  let pendingBody: Promise<string | undefined> | undefined;
  const provider = player({ loadCredentials: async () => [
    { model: 'primary', apiKey: 'primary-secret', baseUrl: 'https://model.test' },
    { model: 'backup', apiKey: 'backup-secret', baseUrl: 'https://model.test' },
  ], onTrace(info) {
    events.push(info);
    return { complete(result) { if (result.pendingResponseBody) pendingBody = result.pendingResponseBody; events.push(result); throw Error('observer'); },
      parsed(result) { events.push(result); throw Error('observer'); } };
  }, fetch: async (_url, init) => {
    sent.push(init.body);
    return new Response(sent.length === 1 ? raw : finalBody, { status: sent.length === 1 ? status : 200 });
  } });
  if (status === 200) {
    await expect(provider.speak(context(), speech, speechCall)).rejects.toMatchObject({ reason: 'failed', requests: 1 });
    expect(sent).toHaveLength(1);
    expect(events).toEqual([
      expect.objectContaining({ requestId: binding.requestId, requestBody: sent[0], attempt: 'initial', roleId: 'empath' }),
      expect.objectContaining({ responseBody: raw.replace('primary-secret', '[REDACTED]'), reason: 'invalid-response' }),
    ]);
    return;
  }
  expect((await provider.speak(context(), speech, speechCall)).answer).toEqual({ say: ['backup-secret'] });
  expect(await pendingBody).toBe(raw.replace('primary-secret', '[REDACTED]'));
  expect(events).toEqual([
    expect.objectContaining({ requestId: binding.requestId, requestBody: sent[0], attempt: 'initial', roleId: 'empath' }),
    expect.objectContaining({ responseBody: undefined, reason: 'http' }),
    expect.objectContaining({ requestId: binding.requestId, requestBody: sent[1], attempt: 'fallback' }),
    expect.objectContaining({ responseBody: finalBody.replace('backup-secret', '[REDACTED]'), responseText: finalText.replace('backup-secret', '[REDACTED]') }),
    { status: 'succeeded', result: { update: {}, answer: { say: ['[REDACTED]'] } } },
  ]);
});

it('scrubs credentials nested inside serialized model text without changing the returned answer', async () => {
  const key = 'ordinary"quoted\\token';
  const text = JSON.stringify({ update: {}, answer: { say: [key] } });
  const wire = JSON.stringify({ choices: [{ message: { content: text } }] });
  let body = '';
  const output = await player({
    loadCredentials: async () => [{ baseUrl: 'https://model.test', apiKey: key, model: 'model' }],
    fetch: async () => new Response(wire),
    onTrace: () => ({ parsed() {}, complete(receipt) { body = receipt.responseBody!; } }),
  }).speak(context(), speech, speechCall);
  expect(output.answer).toEqual({ say: [key] });
  expect(JSON.parse(JSON.parse(body).choices[0].message.content).answer.say).toEqual(['[REDACTED]']);
});

it('scrubs recoverable nested escapes from truncated text while preserving unrelated wire bytes', async () => {
  const key = 'ordinary"quoted\\token';
  let echoed = JSON.stringify({ echo: key });
  let safe = JSON.stringify({ echo: '[REDACTED]' });
  for (let depth = 0; depth < 4; depth++) {
    echoed = JSON.stringify({ message: echoed });
    safe = JSON.stringify({ message: safe });
  }
  const before = 'not-json \\u0042  ' + '\n';
  const after = ' malformed \\u12XY';
  const received = before + echoed.slice(0, -2) + after;
  let captured: string | undefined;
  await player({ loadCredentials: async () => [{ baseUrl: 'https://model.test', model: 'm', apiKey: key }],
    onTrace: () => ({ parsed() {}, complete(info) { captured = info.responseBody; } }),
    fetch: async () => new Response(received),
  }).speak(context(), speech, speechCall).catch(() => {});
  expect(captured).toBe(before + safe.slice(0, -2) + after);
});

it('dispatches fallback and releases reservations while a diagnostic HTTP error body remains unread', async () => {
  const body = deferred<string>();
  const events: string[] = [];
  let errorBody: Promise<string | undefined> | undefined;
  const pending = player({ onTrace: () => ({ parsed() {}, complete(info) {
    if (info.reason === 'http') errorBody = info.pendingResponseBody;
  } }), reserveAttempt: () => { events.push('reserve'); return () => { events.push('release'); }; },
    fetch: async () => {
      const count = events.filter(event => event === 'send').length;
      events.push('send');
      if (count === 0) return { ok: false, status: 503, text: () => body.pending, json: async () => null };
      return completion(silent);
    },
  }).speak(context(), speech, speechCall);
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(events).toEqual(['reserve', 'send', 'release', 'reserve', 'send', 'release']);
    await expect(pending).resolves.toMatchObject(silent);
  } finally { body.resolve('late diagnostic'); await pending; }
  expect(await errorBody).toBe('late diagnostic');
});

it('stops immediately on HTTP 401/402 when no backup credential exists, while still trying backup credentials', async () => {
  const singleCalls: string[] = [];
  await expect(player({
    fetch: async (_url, init) => {
      singleCalls.push(JSON.parse(init.body).model);
      return { ok: false, status: 401, json: async () => ({}) };
    },
  }).speak(context(), speech, speechCall)).rejects.toMatchObject({ reason: 'failed', requests: 1, httpStatus: 401 });
  expect(singleCalls).toEqual(['test-model']);

  const backupCalls: string[] = [];
  const withBackup = async () => {
    const [primary] = await credentials();
    return [primary!, { ...primary!, model: 'backup-model', apiKey: 'backup-key' }];
  };
  await expect(player({
    loadCredentials: withBackup,
    fetch: async (_url, init) => {
      backupCalls.push(JSON.parse(init.body).model);
      return backupCalls.length === 1
        ? { ok: false, status: 402, json: async () => ({}) }
        : completion(silent);
    },
  }).speak(context(), speech, speechCall)).resolves.toMatchObject(silent);
  expect(backupCalls).toEqual(['test-model', 'backup-model']);
});
