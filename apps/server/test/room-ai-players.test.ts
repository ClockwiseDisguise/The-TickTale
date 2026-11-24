import { afterEach, expect, it } from 'vitest';
import { createCredentialCipher } from '@ticktale/accounts';
import type { Application } from '@ticktale/communication';
import type { AccountId, RandomSource, Storyteller, StorytellerQuestion } from '@ticktale/core';
import type { LlmPlayer, PlayerCallOptions, PlayerContext, PlayerDecisionIntent, PlayerQuestion, PlayerSpeechIntent, PlayerSpeechOpportunity, PlayerSpeechTiming } from '@ticktale/llm';
import { createLlmPlayer, resolveFixedStorytellerAnswer } from '@ticktale/llm';
import { createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository, createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore } from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, type AccountProfileDto, type ClientRequest, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../src/application/create-application.js';
import { loadPlayerPresets } from '../src/ai-player/runtime/player-presets.js';
import { createRoomAiPlayers } from '../src/ai-player/runtime/room-ai-players.js';
import { createAccountServices } from '../src/composition/services.js';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const dispose of cleanup.splice(0)) dispose(); });
const random: RandomSource = { next: () => 0, int: min => min, pick: rows => rows[0]!, shuffle: rows => [...rows] };
const profile = (id: string): AccountProfileDto => ({ id, username: id, displayName: id, email: `${id}@test.invalid`, avatar: null, avatarFrameId: null, bubbleThemeId: null, createdAt: 1, recordsVisibility: 'private', role: 'user' });
const timing: PlayerSpeechTiming = { delaysMs: { opening: [0, 0], proactive: [0, 0], mentioned: [0, 0], reply: [0, 0], defense: [0, 0] }, publicGapMs: [0, 0], publicCooldownMs: [0, 0], directCooldownMs: [0, 0], humanPauseMs: 2000 };
const result = <T>(context: PlayerContext, id: string, intent: T) => ({ gameId: context.gameId, playerId: context.playerId, requestId: id, intent });
function intent(question: PlayerQuestion): PlayerDecisionIntent {
  switch (question.kind) {
    case 'choosePlayers': return { kind: question.kind, seats: question.candidates.slice(0, question.min) };
    case 'chooseRole': return { kind: question.kind, roleId: question.candidates[0]! };
    case 'chooseAlignment': return { kind: question.kind, alignment: question.candidates[0]! };
    case 'nominate': return { kind: question.kind, targetSeat: question.candidates.at(-1)! };
    case 'vote': return { kind: question.kind, raised: question.canRaise, useDeadVote: question.canRaise && question.isDead };
    case 'ability': return { kind: 'skip' };
    case 'confirm': return { kind: 'confirm' };
  }
}
const silent: LlmPlayer = { speak: async (context, opportunity) => result(context, opportunity.id, { kind: 'silent' }), decide: async (context, question) => result(context, question.id, intent(question)) };
async function fixture(player: LlmPlayer = silent, roles = ['soldier', 'mayor', 'slayer', 'poisoner', 'imp'], automated = false, chatSeconds = 60, normalRoom = false) {
  let clock = 1_000_000;
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000, aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 7)) });
  if (automated) {
    const preset = await services.aiPresets.create({ name: 'Test', baseUrl: 'https://test.invalid/chat/completions' });
    await services.aiSettings.update('host' as AccountId, [{ id: 'test', presetId: preset.id, apiKey: 'test', model: 'test' }]);
  }
  const runtime = createApplication(services, 'session', { now: () => clock, random, manualClock: true, recordGame: false,
    storyteller: automated ? () => ({ decide: (async (question: StorytellerQuestion) => {
      const fixed = resolveFixedStorytellerAnswer(question); if (fixed) return fixed.answer;
      if (question.type === 'freeform' && question.form?.type === 'bluffs') return question.form.roles.slice(0, question.form.count).map(role => role.id);
      throw new Error('Unexpected storyteller question');
    }) as Storyteller['decide'] }) : undefined });
  cleanup.push(() => runtime.dispose());
  const host = profile('host'), humans = [profile('human'), ...[2, 3, 4, 5].map(seat => profile(`bot${seat}`))];
  const send = (actor: AccountProfileDto, type: ClientRequest['type'], payload: unknown) => runtime.application.request(actor, clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload }));
  const room = await send(host, 'room.create', { title: 'AI seats', roomKey: 'Night-26' }) as RoomViewDto;
  const roomId = room.id;
  await send(host, 'room.chooseStoryteller', { roomId, kind: automated ? 'ai' : 'human' });
  for (const [index, actor] of humans.entries()) {
    await send(actor, 'room.join', { roomId, roomKey: 'Night-26' });
    await send(actor, 'room.sit', { roomId, seat: index + 1 });
  }
  const script = { id: 'test', name: 'Test', roles: [...new Set([...roles, 'chef', 'empath', 'washerwoman'])], minPlayers: 5, maxPlayers: 15 };
  if (automated) {
    await send(host, 'room.setScript', { roomId, script });
    await send(host, 'game.start', { roomId });
  } else await send(host, 'game.start', { roomId, configuration: { seatCount: 5, script, times: { night: 15, chat: chatSeconds, nomination: 10, debate: 15, vote: 5 }, rolePresets: roles.map((role, index) => ({ seat: index + 1, role })) } });
  for (let step = 0; step < 10 && (await runtime.application.snapshot(host, roomId)).game?.lifecycle !== 'ready'; step++) await new Promise<void>(resolve => setImmediate(resolve));
  const submissions: { actor: string; request: ClientRequest }[] = [];
  const application: Application = { ...runtime.application, request: async (actor, request) => { submissions.push({ actor: actor.id, request }); return runtime.application.request(actor, request); } };
  const presets = normalRoom ? loadPlayerPresets().forGame((await runtime.application.snapshot(host, roomId)).game!.id, humans.slice(1).map(actor => actor.id)) : undefined;
  const controller = createRoomAiPlayers({ application, roomId, players: humans.slice(1), player, now: () => clock, random: () => 0, timing, presets });
  cleanup.push(() => controller.dispose());
  const command = (type: string, extra = {}) => send(host, 'game.command', { roomId, command: { type, ...extra } });
  async function pump(count = 1) { for (let index = 0; index < count; index++) { runtime.tick(); await controller.tick(); await new Promise<void>(resolve => setImmediate(resolve)); } }
  async function hostQuestions() {
    const snapshot = await runtime.application.snapshot(host, roomId);
    for (const decision of snapshot.game?.decisions ?? []) {
      if (decision.kind !== 'storyteller') continue;
      const answer = decision.type === 'bluffs' ? decision.roles.slice(0, 3) : decision.type === 'information' ? decision.information?.value : ['confirmation', 'grimoire'].includes(decision.type) ? { confirmed: true } : true;
      await send(host, 'decision.answer', { roomId, decisionId: decision.id, answer });
    }
  }
  async function day() {
    await command('enterNight');
    for (let step = 0; step < 40; step++) { await hostQuestions(); await pump(); }
    expect((await runtime.application.snapshot(host, roomId)).game?.busy).toBe(false);
    await command('enterDay'); await pump(4);
  }
  return { runtime, application, controller, humans, host, roomId, send, command, pump, hostQuestions, day, submissions, advance: (ms: number) => { clock += ms; } };
}

it('answers a bot night choice with a deterministic legal fallback from its authorized context', async () => {
  const contexts: PlayerContext[] = [];
  const f = await fixture({ ...silent, decide: async (context, question) => { contexts.push(context); if (question.kind === 'choosePlayers') throw new Error('offline'); return result(context, question.id, intent(question)); } });
  await f.command('enterNight');
  for (let step = 0; step < 25; step++) { await f.hostQuestions(); await f.pump(); }
  const bot = f.humans[3]!;
  const snapshot = await f.application.snapshot(bot, f.roomId);
  expect(snapshot.game?.actions.find(action => action.actorSeat === 4)?.targets).toEqual([1]);
  expect(contexts.find(context => context.playerId === bot.id)?.self.role).toBe('poisoner');
  expect(contexts.every(context => context.information?.every(row => row.playerId === context.playerId))).toBe(true);
  expect(JSON.stringify(contexts)).not.toContain('"drunk"');
  expect(f.submissions.filter(row => row.request.type === 'decision.answer').map(row => row.actor)).toEqual(['bot4']);
});

it('keeps ticks responsive and aborts an obsolete decision before a late provider resolves', async () => {
  let resolveChoice: (() => void) | undefined;
  let signal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide: (context, question, options) => {
    if (question.kind !== 'choosePlayers') return silent.decide(context, question, options);
    signal = options?.signal;
    return new Promise(resolve => { resolveChoice = () => resolve(result(context, question.id, intent(question))); });
  } });
  await f.command('enterNight');
  for (let step = 0; step < 25 && !resolveChoice; step++) { await f.hostQuestions(); await f.pump(); }
  expect(resolveChoice).toBeTypeOf('function');
  await f.controller.tick(); // the unresolved model must never hold the controller tick open
  f.controller.dispose();
  expect(signal?.aborted).toBe(true);
  resolveChoice!(); await f.pump(3);
  expect(f.submissions.some(row => row.request.type === 'decision.answer')).toBe(false);
});

it('cancels a night answer after its actual decision delegates and ignores a late result', async () => {
  let late: (() => void) | undefined;
  let signal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide: (context, question, options) => {
    if (question.kind !== 'choosePlayers') return silent.decide(context, question, options);
    signal = options?.signal;
    return new Promise(resolve => { late = () => resolve(result(context, question.id, intent(question))); });
  } });
  await f.command('enterNight');
  for (let step = 0; step < 25 && !late; step++) { await f.hostQuestions(); await f.pump(); }
  expect(late).toBeTypeOf('function');
  f.advance(15_000); await f.pump();
  expect(signal?.aborted).toBe(true);
  const decision = (await f.application.snapshot(f.host, f.roomId)).game!.decisions.find(row => row.kind === 'choose')!;
  expect(decision.delegated).toBe(true);
  late!(); await f.pump(2);
  expect(f.submissions.some(row => row.request.type === 'decision.answer')).toBe(false);
});

it('discards public drafts when the day stage changes before the provider finishes', async () => {
  const drafts: (() => void)[] = [];
  const f = await fixture({ ...silent, speak: (context, opportunity) => new Promise(resolve => {
    drafts.push(() => resolve(result(context, opportunity.id, { kind: 'public', body: 'expired opening' })));
  }) });
  await f.day();
  expect(drafts.length).toBeGreaterThan(0);
  await f.command('nominations'); await f.pump();
  drafts.forEach(resolve => resolve()); await f.pump(3);
  expect(f.submissions.some(row => row.request.type === 'chat.send')).toBe(false);
});

it('shares spaced, bounded opening and later turns around a quiet table', async () => {
  const calls: string[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => {
    calls.push(context.playerId);
    return result(context, opportunity.id, { kind: 'public', body: '我想听听其他人的线索。' });
  } }, undefined, false, 300);
  await f.day();
  expect(calls).toHaveLength(1);
  f.advance(20_000); await f.pump(4);
  expect(calls).toHaveLength(1);
  for (let step = 0; step < 6; step++) { f.advance(45_000); await f.pump(4); }
  expect(new Set(calls.slice(0, 4)).size).toBe(4);
  expect(calls.length).toBeLessThanOrEqual(5);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(calls.length);
});

it('coalesces human public messages, choosing one mentioned seat or a single listener for an open question', async () => {
  const calls: PlayerContext[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => {
    calls.push(context);
    return result(context, opportunity.id, { kind: 'public', body: '我先说一下。' });
  } });
  await f.day(); calls.length = 0;
  const publicChat = (body: string) => f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body });
  await publicChat('有人愿意分享昨晚的线索吗？');
  await publicChat('可以先说你看到什么。');
  await f.pump(); expect(calls).toHaveLength(0);
  f.advance(2000); await f.pump(3);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.chat?.at(-1)?.body).toBe('可以先说你看到什么。');
  calls.length = 0;
  await publicChat('3号、4号有收到消息吗？');
  await publicChat('4号先说吧。');
  await f.pump();
  await publicChat('我还想听听理由。');
  f.advance(2000); await f.pump(3);
  expect(calls.map(context => context.playerId)).toEqual(['bot4']);
  calls.length = 0;
  await publicChat('嗯嗯');
  f.advance(2000); await f.pump(3);
  expect(calls).toHaveLength(0);
});

it('discards an obsolete ambient draft without repeated model calls and keeps a slow human response ahead of ambient turns', async () => {
  const calls: { playerId: string; signal: PlayerCallOptions['signal']; finish(): void }[] = [];
  const f = await fixture({ ...silent, speak: (context, opportunity, options) => new Promise(resolve => {
    calls.push({ playerId: context.playerId, signal: options?.signal, finish: () => resolve(result(context, opportunity.id, { kind: 'public', body: '我怀疑他的说法。' })) });
  }) }, undefined, false, 300);
  await f.day();
  const initial = calls.length;
  for (let step = 0; step < 3; step++) {
    await f.send(f.humans[3]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: `新的公开信息 ${step}` });
    await f.pump();
  }
  expect(calls).toHaveLength(initial);
  expect(calls[0]!.signal?.aborted).toBe(true);
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: '2号，你为什么怀疑他？' });
  f.advance(2000); await f.pump(3);
  expect(calls.at(-1)?.playerId).toBe('bot2');
  f.advance(45_000); await f.pump(3);
  expect(calls).toHaveLength(initial + 1);
  expect(calls.at(-1)?.signal?.aborted).toBe(false);
  calls.at(-1)!.finish(); await f.pump(4);
  expect(calls).toHaveLength(initial + 1);
});

it('routes private chat to recipients and debounces human replies without changing another seat context', async () => {
  const calls: { context: PlayerContext; opportunity: PlayerSpeechOpportunity; signal: PlayerCallOptions['signal']; resolve: (intent: PlayerSpeechIntent) => void }[] = [];
  const f = await fixture({ ...silent, speak: (context, opportunity, options) => new Promise(resolve => { calls.push({ context, opportunity, signal: options?.signal, resolve: intent => resolve(result(context, opportunity.id, intent)) }); }) });
  await f.day();
  const otherOpening = calls.find(call => call.context.playerId === 'bot2' && call.opportunity.kind === 'public')!;
  expect(otherOpening).toBeDefined();
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'direct', peerAccountId: 'bot3', body: 'secret-only-bot3' });
  await f.pump();
  expect(otherOpening.signal?.aborted).toBe(false);
  expect(calls.some(call => call.opportunity.kind === 'reply')).toBe(false);
  f.advance(2000); await f.pump();
  const reply = calls.find(call => call.context.playerId === 'bot3' && call.opportunity.kind === 'reply')!;
  expect(reply.context.chat?.some(row => row.body === 'secret-only-bot3')).toBe(true);
  expect(calls.filter(call => call.context.playerId !== 'bot3').every(call => !JSON.stringify(call.context).includes('secret-only-bot3'))).toBe(true);
  reply.resolve({ kind: 'direct', peerId: 'human', body: 'private response' }); await f.pump(3);
  const sent = f.submissions.filter(row => row.request.type === 'chat.send');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ actor: 'bot3', request: { payload: { channel: 'direct', peerAccountId: 'human', body: 'private response' } } });
});

it('answers a private question from an unseated human host without giving the host a vote or a player seat', async () => {
  const seen: PlayerContext[] = [];
  const f = await fixture({ ...silent, speak: async (context, task) => {
    if (task.kind !== 'reply') return result(context, task.id, {kind:'silent'});
    seen.push(context);
    return result(context, task.id, {kind:'direct', peerId:task.peerId, body:'收到，我自己核对。'});
  } });
  await f.day();
  await f.send(f.host, 'chat.send', {roomId:f.roomId,channel:'direct',peerAccountId:'bot3',body:'你收到消息了吗？'});
  f.advance(2000); await f.pump(4);
  expect(seen).toHaveLength(1);
  expect(seen[0]!.players.some(row => row.id === f.host.id)).toBe(false);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toMatchObject([
    {actor:'bot3',request:{payload:{peerAccountId:f.host.id,channel:'direct'}}},
  ]);
});

it('bounds private reply regeneration when unrelated public messages keep changing its context', async () => {
  const calls: string[] = [];
  const f = await fixture({ ...silent, speak: (context, opportunity) => {
    if (opportunity.kind !== 'reply') return silent.speak(context, opportunity);
    calls.push(opportunity.id);
    return new Promise(() => {});
  } });
  await f.day();
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'direct', peerAccountId: 'bot3', body: '你昨晚看到了什么？' });
  f.advance(2000); await f.pump(3);
  for (let step = 0; step < 4; step++) {
    await f.send(f.humans[3]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: `新的发言 ${step}` });
    await f.pump(3);
  }
  expect(calls).toHaveLength(2);
  expect(new Set(calls).size).toBe(1);
});

it('serializes nominations and prepares legal votes for future pointer seats', async () => {
  const f = await fixture(); await f.day(); await f.command('nominations'); await f.pump(5);
  const nominated = await f.application.snapshot(f.host, f.roomId);
  expect(nominated.game?.pendingNomination).toEqual({ nominator: 2, nominee: 5 });
  expect(f.submissions.filter(row => row.request.type === 'game.command' && row.request.payload.command.type === 'nominate')).toHaveLength(1);
  await f.hostQuestions(); await f.pump(3);
  await f.command('startVote'); await f.pump(5);
  const voting = (await f.application.snapshot(f.host, f.roomId)).game?.voting;
  expect(voting).not.toBeNull();
  expect(voting?.ballots.filter(row => row.seat !== 1).every(row => row.raised)).toBe(true);
  expect(f.submissions.filter(row => row.request.type === 'vote.set')).toHaveLength(4);
});

const withdrawal = '我退水，我是圣徒，刚才跳调查员是想吃夜刀。';
const witness = '提名前他已私下向我报过圣徒。';
const abstain = { kind: 'vote', raised: false, useDeadVote: false } as const;

async function prepareVote(f: Awaited<ReturnType<typeof fixture>>) {
  await f.day(); await f.command('nominations'); await f.pump(5); await f.hostQuestions(); await f.pump(3);
}

const publicChat = (f: Awaited<ReturnType<typeof fixture>>, seat: number, body: string) =>
  f.send(f.humans[seat - 1]!, 'chat.send', { roomId: f.roomId, channel: 'public', body });

it.each(['before-decision', 'before-count', 'after-count'] as const)('applies an observed withdrawal %s while its ballot is still mutable', async timing => {
  const seen: PlayerContext[] = [];
  const f = await fixture({ ...silent, decide: async (context, question) => {
    if (question.kind !== 'vote' || context.seat !== 3) return silent.decide(context, question);
    seen.push(context);
    return result(context, question.id, { kind: 'vote', raised: !context.chat?.some(message => message.body === withdrawal), useDeadVote: false });
  } });
  await prepareVote(f);
  const sendWithdrawal = () => publicChat(f, 5, withdrawal);
  if (timing === 'before-decision') await sendWithdrawal();
  await f.command('startVote'); await f.pump(5);
  if (timing === 'before-count') { await sendWithdrawal(); await f.pump(3); }
  if (timing === 'after-count') {
    for (let step = 0; step < 3; step++) { f.advance(5001); await f.pump(2); }
    const game = (await f.application.snapshot(f.host, f.roomId)).game!;
    expect(game.voting!.ballots.find(ballot => ballot.seat === 3)?.counted).toBe(true);
    await sendWithdrawal(); await f.pump(3);
  }
  expect(seen).toHaveLength(timing === 'before-count' ? 2 : 1);
  expect(seen[0]!.chat?.some(message => message.body === withdrawal)).toBe(timing === 'before-decision');
  if (timing === 'before-count') {
    expect(seen[1]!.chat?.some(message => message.body === withdrawal)).toBe(true);
    for (let step = 0; step < 3; step++) { f.advance(5001); await f.pump(2); }
  }
  const game = (await f.application.snapshot(f.host, f.roomId)).game!;
  const ballot = game.voting!.ballots.find(ballot => ballot.seat === 3);
  expect(ballot?.raised).toBe(timing === 'after-count');
  expect(ballot?.counted).toBe(timing === 'before-decision' ? undefined : timing === 'after-count');
});

it('uses one review for new independent testimony and avoids a redundant submission', async () => {
  const seen: PlayerContext[] = [];
  const f = await fixture({ ...silent, async decide(context, question) {
    if (question.kind === 'vote' && context.seat === 3) seen.push(context);
    return silent.decide(context, question);
  } });
  await prepareVote(f);
  await publicChat(f, 2, '我是调查员，昨晚我主动验了4号是坏人。');
  await publicChat(f, 5, withdrawal);
  await f.command('startVote'); await f.pump(4);
  await publicChat(f, 1, '转述2号：他说主动验了4号是坏人。');
  await publicChat(f, 4, '我也是转述2号的原话，没有独立信息。');
  await publicChat(f, 5, withdrawal);
  await publicChat(f, 2, '我也同意5号，先听他说完。');
  await publicChat(f, 4, '我看到5号上线了。');
  await publicChat(f, 4, '转述2号：“我看到5号是恶魔。”；我看到5号上线了。');
  await f.pump(4);
  expect(seen).toHaveLength(1);
  await publicChat(f, 1, witness); await f.pump(4);
  expect(seen).toHaveLength(2);
  expect(seen[1]!.viewpoint?.evidence).toEqual(expect.arrayContaining([
    expect.objectContaining({ text: expect.stringContaining(witness), speakerId: 'human', interpretation: 'unverified-player-claim' }),
  ]));
  await publicChat(f, 5, '我撤回调查员身份，我是圣徒。'); await f.pump(4);
  expect(seen).toHaveLength(2);
  expect(f.submissions.filter(row => row.actor === 'bot3' && row.request.type === 'vote.set')).toHaveLength(1);
  expect((await f.application.snapshot(f.host, f.roomId)).game?.voting?.ballots.find(row => row.seat === 3)?.raised).toBe(true);
});

it.each(['我看到4号是恶魔。5号已经发言。', '5号已经发言。我看到4号是恶魔。'])('ignores firsthand testimony about a different seat in %s', async unrelated => {
  const seen: PlayerContext[] = [];
  const f = await fixture({ ...silent, async decide(context, question) {
    if (question.kind === 'vote' && context.seat === 3) seen.push(context);
    return silent.decide(context, question);
  } });
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  await publicChat(f, 4, unrelated); await f.pump(4);
  expect(seen).toHaveLength(1);
  const relevant = '我看到5号是恶魔。';
  await publicChat(f, 4, relevant); await f.pump(4);
  expect(seen).toHaveLength(2);
  expect(seen[1]!.chat?.some(row => row.body === relevant)).toBe(true);
});

it.each(['initial pending', 'review pending', 'commit refresh'] as const)('discards a ballot generated from old evidence during %s', async when => {
  const calls: { context: PlayerContext; resolve(): void; signal: PlayerCallOptions['signal'] }[] = [];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (question.kind !== 'vote' || context.seat !== 3) return silent.decide(context, question);
    return new Promise(resolve => calls.push({ context, signal: options?.signal, resolve: () => resolve(result(context, question.id,
      calls.length === 1 ? intent(question) : abstain)) }));
  } });
  const submissions = () => f.submissions.filter(row => row.actor === 'bot3' && row.request.type === 'vote.set');
  await prepareVote(f); await f.command('startVote'); await f.pump(3);
  expect(calls).toHaveLength(1);
  if (when === 'review pending') {
    calls[0]!.resolve(); await f.pump(2);
    expect(submissions()).toHaveLength(1);
    await publicChat(f, 5, withdrawal); await f.pump(2);
    expect(calls).toHaveLength(2);
    await publicChat(f, 1, witness);
    calls[1]!.resolve(); await f.pump(4);
    expect(calls[1]!.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(2);
    expect(submissions()).toHaveLength(1);
    expect((await f.application.snapshot(f.host, f.roomId)).game?.voting?.ballots.find(row => row.seat === 3)?.raised).toBe(true);
    return;
  }
  if (when === 'commit refresh') {
    const snapshot = f.application.snapshot;
    let reads = 0;
    f.application.snapshot = async (actor, roomId) => {
      const value = await snapshot(actor, roomId);
      if (actor.id === 'bot3' && ++reads === 2) await publicChat(f, 5, withdrawal);
      return value;
    };
  } else await publicChat(f, 5, withdrawal);
  calls[0]!.resolve(); await f.pump(3);
  expect(calls).toHaveLength(2);
  expect(calls[1]!.context.chat?.some(row => row.body === withdrawal)).toBe(true);
  expect(submissions()).toHaveLength(0);
  calls[1]!.resolve(); await f.pump(3);
  expect(submissions()).toHaveLength(1);
  expect((await f.application.snapshot(f.host, f.roomId)).game?.voting?.ballots.find(row => row.seat === 3)?.raised).toBe(false);
});

it.each(['failure', 'timeout', 'counted', 'shortened deadline', 'declaration pause'] as const)('keeps the accepted ballot after a review ends in %s', async ending => {
  let calls = 0, finish!: () => void, signal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (question.kind !== 'vote' || context.seat !== 3 || ++calls === 1) return silent.decide(context, question);
    signal = options?.signal;
    if (ending === 'failure') return Promise.reject(new Error('offline'));
    return new Promise(resolve => { finish = () => resolve(result(context, question.id, abstain)); });
  } });
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  await publicChat(f, 5, withdrawal); await f.pump(3);
  expect(calls).toBe(2);
  if (ending === 'timeout') { f.advance(15_000); await f.controller.tick(); finish(); }
  if (ending === 'counted') {
    const voteId = (await f.application.snapshot(f.host, f.roomId)).game!.voting!.id;
    for (let step = 0; step < 3; step++) await f.send(f.host, 'vote.advance', { roomId: f.roomId, voteId });
    finish();
  }
  let declaration: Promise<unknown> | undefined;
  if (ending === 'shortened deadline' || ending === 'declaration pause') {
    const snapshot = f.application.snapshot;
    const vote = (await snapshot(f.host, f.roomId)).game!.voting!;
    await f.send(f.host, 'vote.advance', { roomId: f.roomId, voteId: vote.id });
    await f.send(f.host, 'vote.advance', { roomId: f.roomId, voteId: vote.id });
    let reads = 0;
    f.application.snapshot = async (actor, roomId) => {
      if (actor.id === 'bot3' && ++reads === 2) {
        if (ending === 'shortened deadline') f.advance(5000);
        else {
          declaration = f.send(f.humans[2]!, 'game.command', { roomId, command: { type: 'publicClaim',
            claim: { type: 'slayer', target: 4, intentId: 'pending' } } });
          for (let attempt = 0; attempt < 8; attempt++) {
            if ((await snapshot(actor, roomId)).game?.pendingDeclarationReview) break;
            await new Promise<void>(resolve => setImmediate(resolve));
          }
        }
      }
      return snapshot(actor, roomId);
    };
    finish();
  }
  await f.controller.tick();
  if (declaration) {
    await f.command('reviewDeclaration', { id: 'pending', actor: 3, day: 1, allow: false });
    await declaration;
    await publicChat(f, 1, witness);
  }
  if (ending !== 'shortened deadline') await f.pump(4);
  expect(signal?.aborted).toBe(true);
  expect(calls).toBe(2);
  expect(f.submissions.filter(row => row.actor === 'bot3' && row.request.type === 'vote.set')).toHaveLength(1);
  const ballot = (await f.application.snapshot(f.host, f.roomId)).game?.voting?.ballots.find(row => row.seat === 3);
  expect(ballot?.raised).toBe(true);
  expect(ballot?.counted === true).toBe(ending === 'counted');
});

it('reoffers an interrupted initial decision when the same vote resumes after a declaration', async () => {
  let calls = 0, signal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (question.kind === 'vote' && context.seat === 3) {
      if (++calls === 1) { signal = options?.signal; return new Promise(() => {}); }
      if (context.chat?.some(row => row.body === withdrawal)) return Promise.resolve(result(context, question.id, abstain));
    }
    return silent.decide(context, question);
  } });
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  const voteId = (await f.application.snapshot(f.host, f.roomId)).game!.voting!.id;
  const declaration = f.send(f.humans[2]!, 'game.command', { roomId: f.roomId, command: { type: 'publicClaim',
    claim: { type: 'slayer', target: 4, intentId: 'pause-initial' } } });
  await f.pump(3);
  expect(signal?.aborted).toBe(true);
  expect(calls).toBe(1);
  await f.command('reviewDeclaration', { id: 'pause-initial', actor: 3, day: 1, allow: false });
  await declaration; await f.pump(4);
  const resumed = (await f.application.snapshot(f.host, f.roomId)).game!.voting!;
  expect(resumed.id).toBe(voteId);
  expect(resumed.ballots.find(row => row.seat === 3)?.raised).toBe(true);
  await publicChat(f, 5, withdrawal); await f.pump(4);
  expect(calls).toBe(3);
  expect((await f.application.snapshot(f.host, f.roomId)).game?.voting?.ballots.find(row => row.seat === 3)?.raised).toBe(false);
});

it.each([
  { ballot: 'initial', refresh: 'before' }, { ballot: 'initial', refresh: 'after' },
  { ballot: 'Butler eligibility', refresh: 'before' }, { ballot: 'Butler eligibility', refresh: 'after' },
  { ballot: 'Butler eligibility', refresh: 'during an older read before' },
] as const)('resumes $ballot after testimony $refresh the first paused snapshot', async ({ ballot, refresh }) => {
  const butler = ballot === 'Butler eligibility', seat = butler ? 2 : 3;
  const pendingCall = butler ? 3 : 1;
  const seen: PlayerContext[] = [];
  let finishObsolete!: () => void, obsoleteSignal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (question.kind !== 'vote' || context.seat !== seat) return silent.decide(context, question);
    seen.push(context);
    if (seen.length === pendingCall) {
      obsoleteSignal = options?.signal;
      return new Promise(resolve => { finishObsolete = () => resolve(result(context, question.id, abstain)); });
    }
    return !butler && seen.length === 3 ? Promise.resolve(result(context, question.id, abstain)) : silent.decide(context, question);
  } }, butler ? ['soldier', 'butler', 'recluse', 'baron', 'imp'] : undefined);
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  const current = async () => (await f.application.snapshot(f.humans[seat - 1]!, f.roomId)).game!.voting!;
  if (butler) {
    await publicChat(f, 5, withdrawal); await f.pump(3);
    await f.send(f.humans[0]!, 'vote.set', { roomId: f.roomId, voteId: (await current()).id, raised: true, useDeadVote: false });
    await f.pump(3);
  }
  expect(seen).toHaveLength(pendingCall);
  const before = await current();
  const openDeclaration = () => f.send(f.humans[3]!, 'game.command', { roomId: f.roomId, command: { type: 'publicClaim',
    claim: { type: 'slayer', target: 5, intentId: 'pause-generation' } } });
  const testimony = '我看到5号是恶魔。';
  if (refresh === 'during an older read before') {
    const snapshot = f.application.snapshot;
    let sent = false;
    f.application.snapshot = async (actor, roomId) => {
      const captured = await snapshot(actor, roomId);
      if (actor.id === `bot${seat}` && !sent) {
        sent = true;
        await openDeclaration();
        await publicChat(f, 1, testimony);
      }
      return captured;
    };
    await f.controller.tick();
  } else {
    await openDeclaration();
    if (refresh === 'after') await f.controller.tick();
    await publicChat(f, 1, testimony);
  }
  expect((await current()).writePaused).toBe(true);
  expect(obsoleteSignal?.aborted).toBe(true);
  finishObsolete(); await f.pump(3);
  expect(seen).toHaveLength(pendingCall);
  expect((await current()).ballots.find(row => row.seat === seat)?.raised).toBe(false);
  await f.command('reviewDeclaration', { id: 'pause-generation', actor: 4, day: 1, allow: false });
  await f.pump(4);
  const resumed = await current();
  expect(resumed).toMatchObject({ id: before.id, cursor: before.cursor, deadline: before.deadline });
  expect(resumed.ballots.find(row => row.seat === seat)?.raised).toBe(true);
  expect(seen).toHaveLength(pendingCall + 1);
  expect(seen.at(-1)!.chat?.some(row => row.body === testimony)).toBe(true);
  await publicChat(f, 5, butler ? '我撤回调查员身份，我是圣徒。' : withdrawal); await f.pump(4);
  expect(seen).toHaveLength(pendingCall + (butler ? 1 : 2));
  expect((await current()).ballots.find(row => row.seat === seat)?.raised).toBe(butler);
});

it('resumes a held current ballot after the old displayed deadline passes', async () => {
  let calls = 0, initialSignal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (question.kind === 'vote' && context.seat === 3 && ++calls === 1) {
      initialSignal = options?.signal;
      return new Promise(() => {});
    }
    return silent.decide(context, question);
  } });
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  const current = async () => (await f.application.snapshot(f.humans[2]!, f.roomId)).game!.voting!;
  const voting = await current();
  const cursor = voting.order.indexOf(3);
  for (let step = voting.cursor; step < cursor; step++) await f.send(f.host, 'vote.advance', { roomId: f.roomId, voteId: voting.id });
  const before = await current();
  await f.send(f.humans[3]!, 'game.command', { roomId: f.roomId, command: { type: 'publicClaim',
    claim: { type: 'slayer', target: 5, intentId: 'pause-current-seat' } } });
  expect((await current()).writePaused).toBe(true);
  f.advance(5001);
  expect(await current()).toMatchObject({ writePaused: true, id: before.id, cursor, deadline: before.deadline });
  await f.pump(3);
  expect(initialSignal?.aborted).toBe(true);
  expect(calls).toBe(1);
  await f.command('reviewDeclaration', { id: 'pause-current-seat', actor: 4, day: 1, allow: false });
  await f.pump(4);
  expect(await current()).toMatchObject({ id: before.id, cursor, deadline: before.deadline + 5001 });
  expect((await current()).ballots.find(row => row.seat === 3)?.raised).toBe(true);
  expect(calls).toBe(2);
});

it.each(['initial', 'initial budget expiry', 'initial with new evidence', 'initial with concurrent evidence', 'eligibility', 'eligibility with new evidence', 'chat review'] as const)('handles declaration rejection during %s ballot dispatch', async attempt => {
  const eligibility = attempt.startsWith('eligibility'), initial = attempt.startsWith('initial');
  const concurrentEvidence = attempt === 'initial with concurrent evidence';
  const evidenceDuringPause = concurrentEvidence || attempt.endsWith('new evidence');
  const newTestimony = '我看到5号是恶魔。';
  const seat = eligibility ? 2 : 3;
  const seen: PlayerContext[] = [];
  const f = await fixture({ ...silent, async decide(context, question) {
    if (context.seat === seat && question.kind === 'vote') {
      seen.push(context);
      if ((attempt === 'chat review' && seen.length === 2) || (initial && evidenceDuringPause && seen.length === 3))
        return result(context, question.id, abstain);
    }
    return silent.decide(context, question);
  } }, eligibility ? ['soldier', 'butler', 'recluse', 'baron', 'imp'] : undefined);
  await prepareVote(f);
  if (!initial) {
    await f.command('startVote'); await f.pump(4);
    if (eligibility) { await publicChat(f, 5, withdrawal); await f.pump(4); }
  }
  let declaration: Promise<unknown> | undefined;
  let accepted = 0;
  const rejected: unknown[] = [];
  const request = f.application.request;
  f.application.request = async (actor, command) => {
    if (actor.id !== `bot${seat}` || command.type !== 'vote.set') return request(actor, command);
    if (!declaration) {
      declaration = f.send(f.humans[3]!, 'game.command', { roomId: f.roomId, command: { type: 'publicClaim',
        claim: { type: 'slayer', target: 5, intentId: 'pause-dispatch' } } });
      for (let step = 0; step < 8; step++) {
        if ((await f.application.snapshot(f.host, f.roomId)).game?.pendingDeclarationReview) break;
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      if (concurrentEvidence) await publicChat(f, 1, newTestimony);
    }
    try { const result = await request(actor, command); accepted++; return result; }
    catch (error) { rejected.push(error); throw error; }
  };
  if (initial) await f.command('startVote');
  if (attempt === 'chat review') await publicChat(f, 5, withdrawal);
  if (eligibility) {
    const voteId = (await f.application.snapshot(f.host, f.roomId)).game!.voting!.id;
    await f.send(f.humans[0]!, 'vote.set', { roomId: f.roomId, voteId, raised: true, useDeadVote: false });
  }
  await f.pump(4);
  const paused = (await f.application.snapshot(f.host, f.roomId)).game!;
  const currentHand = async () => (await f.application.snapshot(f.host, f.roomId)).game!.voting!.ballots.find(ballot => ballot.seat === seat)?.raised;
  expect(paused.pendingDeclarationReview?.id).toBe('pause-dispatch');
  expect(rejected[0]).toMatchObject({ code: 'game-busy' });
  expect(await currentHand()).toBe(attempt === 'chat review');
  const callsBeforeResume = initial ? 1 : eligibility ? 3 : 2;
  expect(seen).toHaveLength(callsBeforeResume);
  if (attempt === 'initial budget expiry') { f.advance(15_001); await f.pump(3); }
  if (evidenceDuringPause && !concurrentEvidence) { await publicChat(f, 1, newTestimony); await f.pump(4); }
  expect(seen).toHaveLength(callsBeforeResume);
  const voterSnapshot = (await f.application.snapshot(f.humans[seat - 1]!, f.roomId)).game!;
  expect(voterSnapshot.pendingDeclarationReview).toBeUndefined();
  expect(voterSnapshot.voting?.writePaused).toBe(true);
  expect(paused.voting?.writePaused).toBeUndefined();
  expect(accepted).toBe(0);
  expect(rejected).toHaveLength(1);
  await f.command('reviewDeclaration', { id: 'pause-dispatch', actor: 4, day: 1, allow: false });
  await declaration; await f.pump(5);
  const resumed = (await f.application.snapshot(f.humans[seat - 1]!, f.roomId)).game!.voting;
  expect(resumed?.id).toBe(paused.voting?.id);
  expect(resumed?.writePaused).toBeUndefined();
  if (evidenceDuringPause) expect(resumed?.deadline).toBe(paused.voting?.deadline);
  expect(await currentHand()).toBe(true);
  expect(accepted).toBe(attempt === 'chat review' ? 0 : 1);
  const callsAfterResume = callsBeforeResume + (evidenceDuringPause || attempt === 'initial budget expiry' ? 1 : 0);
  expect(seen).toHaveLength(callsAfterResume);
  if (evidenceDuringPause) expect(seen.at(-1)?.chat?.some(row => row.body === newTestimony)).toBe(true);
  if (!initial) { await publicChat(f, 1, witness); await f.pump(4); expect(seen).toHaveLength(callsAfterResume); }
  if (initial && evidenceDuringPause) {
    await publicChat(f, 5, withdrawal); await f.pump(4);
    expect(seen).toHaveLength(callsAfterResume + 1);
    expect(await currentHand()).toBe(false);
  }
});

it.each(['completed', 'canceled', 'initial pending'] as const)('reviews an AI defense using only delivered bubbles when %s', async outcome => {
  const seen: PlayerContext[] = [];
  let resolveInitial!: () => void, initialSignal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (question.kind === 'vote' && context.seat === 3) {
      seen.push(context);
      if (outcome === 'initial pending' && seen.length === 1) {
        initialSignal = options?.signal;
        return new Promise(resolve => { resolveInitial = () => resolve(result(context, question.id, intent(question))); });
      }
    }
    return silent.decide(context, question);
  }, async speak(context, opportunity) {
    if (context.seat === 5 && context.stage === 'vote' && opportunity.kind === 'public' && opportunity.id.startsWith('public:'))
      return result(context, opportunity.id, { kind: 'public', body: '我先退水', followUps: ['我是圣徒'] });
    return silent.speak(context, opportunity);
  } });
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  await publicChat(f, 1, '5号，你认真的？');
  f.advance(2000); await f.pump(4);
  const delivered = () => f.submissions.filter(row => row.actor === 'bot5' && row.request.type === 'chat.send');
  expect(delivered()).toHaveLength(1);
  expect(seen).toHaveLength(1);
  if (outcome === 'initial pending') {
    expect(initialSignal?.aborted).toBe(true);
    resolveInitial(); await f.pump(2);
    expect(f.submissions.filter(row => row.actor === 'bot3' && row.request.type === 'vote.set')).toHaveLength(0);
  }
  if (outcome === 'canceled') await publicChat(f, 1, '我听到了。');
  else f.advance(2000);
  await f.pump(4);
  expect(seen).toHaveLength(2);
  expect(seen[1]!.chat?.filter(row => row.senderId === 'bot5').map(row => row.body)).toEqual(
    outcome === 'canceled' ? ['我先退水'] : ['我先退水', '我是圣徒']);
  expect(delivered()).toHaveLength(outcome === 'canceled' ? 1 : 2);
});

it.each(['saint', 'imp'])('reviews a private withdrawal only for its recipient even when the nominee is %s', async role => {
  const seen: string[] = [];
  const roles = role === 'saint' ? ['recluse', 'mayor', 'imp', 'baron', 'saint'] : undefined;
  const f = await fixture({ ...silent, async decide(context, question) {
    if (question.kind === 'vote' && context.chat?.some(row => row.body === withdrawal)) {
      seen.push(context.playerId);
      return result(context, question.id, abstain);
    }
    return silent.decide(context, question);
  } }, roles);
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  await f.send(f.humans[4]!, 'chat.send', { roomId: f.roomId, channel: 'direct', peerAccountId: 'bot3', body: withdrawal });
  await f.pump(4);
  expect(seen).toEqual(['bot3']);
  const ballots = (await f.application.snapshot(f.host, f.roomId)).game!.voting!.ballots;
  expect(ballots.find(row => row.seat === 3)?.raised).toBe(false);
  expect(ballots.find(row => row.seat === 4)?.raised).toBe(true);
});

it('allows a new review for the same seat on a different vote', async () => {
  const seen: string[] = [];
  const f = await fixture({ ...silent, async decide(context, question) {
    if (question.kind === 'vote' && context.seat === 3) seen.push(question.id);
    return silent.decide(context, question);
  } });
  await prepareVote(f); await f.command('startVote'); await f.pump(4);
  await publicChat(f, 5, withdrawal); await f.pump(4);
  const first = (await f.application.snapshot(f.host, f.roomId)).game!.voting!;
  for (const _seat of first.order) await f.send(f.host, 'vote.advance', { roomId: f.roomId, voteId: first.id });
  await f.pump(5); await f.hostQuestions(); await f.pump(3);
  await f.command('startVote'); await f.pump(4);
  const second = (await f.application.snapshot(f.host, f.roomId)).game!.voting!;
  expect(second.id).not.toBe(first.id);
  await publicChat(f, second.nominee, '我收回刚才的调查员身份。'); await f.pump(4);
  expect(seen).toEqual([`vote:${first.id}:unlocked`, `vote:${first.id}:unlocked`, `vote:${second.id}:unlocked`, `vote:${second.id}:unlocked`]);
});

it('gives the nominee the floor while other seats are addressed during their defense', async () => {
  const calls: { playerId: string; stage?: string }[] = [];
  const f = await fixture({ ...silent, speak: (context, opportunity) => {
    calls.push({ playerId: context.playerId, stage: context.stage });
    if (context.stage === 'debate') return new Promise(() => {});
    return silent.speak(context, opportunity);
  } });
  await f.day(); await f.command('nominations'); await f.pump(5); await f.hostQuestions(); await f.pump(3);
  expect(calls.filter(call => call.stage === 'debate').map(call => call.playerId)).toEqual(['bot5']);
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: '3号，同意提名吗？' });
  f.advance(2000); await f.pump(3);
  expect(calls.filter(call => call.stage === 'debate').map(call => call.playerId)).toEqual(['bot5', 'bot5']);
});

it('supplies a context accepted by the actual LLM provider before submitting its validated night answer', async () => {
  let requests = 0;
  const model = createLlmPlayer({ now: () => 1_000_000, loadCredentials: async () => [{ baseUrl: 'https://model.invalid/chat/completions', apiKey: 'test', model: 'test' }],
    fetch: async (_url, input) => {
      requests++;
      const prompt = JSON.parse(input.body).messages[1].content as string;
      const envelope = JSON.parse(prompt.slice(prompt.indexOf('{')));
      const question = envelope.task as PlayerQuestion;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer: intent(question) }) } }] }) };
    } });
  const f = await fixture(model); await f.command('enterNight');
  for (let step = 0; step < 25; step++) { await f.hostQuestions(); await f.pump(); }
  expect(requests).toBeGreaterThan(0);
  expect((await f.application.snapshot(f.humans[3]!, f.roomId)).game?.actions[0]?.targets).toEqual([1]);
});

it.each(['directly', 'after a declaration pause', 'during new firsthand testimony'] as const)('handles the Butler gate unlock %s with the chat review spent', async timing => {
  const canRaise: boolean[] = [];
  let finishUnlock: (() => void) | undefined, unlockSignal: PlayerCallOptions['signal'];
  const f = await fixture({ ...silent, decide(context, question, options) {
    if (context.seat === 2 && question.kind === 'vote') {
      canRaise.push(question.canRaise);
      if (timing !== 'directly' && question.canRaise && canRaise.length === 3) {
        unlockSignal = options?.signal;
        return new Promise(resolve => { finishUnlock = () => resolve(result(context, question.id, intent(question))); });
      }
    }
    return silent.decide(context, question);
  } }, ['soldier', 'butler', 'recluse', 'baron', 'imp']);
  await f.day(); await f.command('nominations'); await f.pump(4); await f.hostQuestions(); await f.pump(3);
  await f.command('startVote'); await f.pump(4);
  let game = (await f.application.snapshot(f.humans[1]!, f.roomId)).game!;
  expect(game.butlerVote).toEqual({ master: 1, unlocked: false });
  expect(game.voting?.ballots.find(ballot => ballot.seat === 2)?.raised).toBe(false);
  await publicChat(f, 5, withdrawal); await f.pump(4);
  expect(canRaise).toEqual([false, false]);
  await f.send(f.humans[0]!, 'vote.set', { roomId: f.roomId, voteId: game.voting!.id, raised: true, useDeadVote: false });
  await f.pump(4);
  if (timing === 'during new firsthand testimony') {
    await publicChat(f, 1, witness);
    expect(unlockSignal?.aborted).toBe(true);
    finishUnlock!(); await f.pump(4);
    await f.send(f.humans[3]!, 'game.command', { roomId: f.roomId, command: { type: 'publicClaim',
      claim: { type: 'slayer', target: 5, intentId: 'pause-after-stale' } } });
    await f.pump(3);
    await f.command('reviewDeclaration', { id: 'pause-after-stale', actor: 4, day: 1, allow: false });
    await f.pump(4);
  }
  if (timing === 'after a declaration pause') {
    const declaration = f.send(f.humans[1]!, 'game.command', { roomId: f.roomId, command: { type: 'publicClaim',
      claim: { type: 'slayer', target: 4, intentId: 'pause-butler' } } });
    await f.pump(3);
    const paused = (await f.application.snapshot(f.humans[1]!, f.roomId)).game!;
    expect(paused.pendingDeclarationReview?.id).toBe('pause-butler');
    expect(paused.voting?.ballots.find(ballot => ballot.seat === 2)?.raised).toBe(false);
    await f.command('reviewDeclaration', { id: 'pause-butler', actor: 2, day: 1, allow: false });
    await declaration; await f.pump(4);
    await publicChat(f, 1, witness); await f.pump(4);
  }
  game = (await f.application.snapshot(f.humans[1]!, f.roomId)).game!;
  expect(game.butlerVote?.unlocked).toBe(true);
  expect(game.voting?.ballots.find(ballot => ballot.seat === 2)?.raised).toBe(timing !== 'during new firsthand testimony');
  expect(canRaise).toEqual(timing === 'after a declaration pause' ? [false, false, true, true] : [false, false, true]);
});

it('opens a Spy grant, remembers only its authorized display, and finishes without blocking night', async () => {
  const calls: PlayerContext[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => { calls.push(context); return result(context, opportunity.id, { kind: 'silent' }); } }, ['soldier', 'mayor', 'slayer', 'spy', 'imp']);
  await f.day();
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: '4号，你怎么看？' });
  f.advance(2000); await f.pump(3);
  const commands = f.submissions.filter(row => row.request.type.startsWith('grimoire.'));
  expect(commands.map(row => [row.actor, row.request.type])).toEqual([['bot4', 'grimoire.open'], ['bot4', 'grimoire.finish']]);
  expect(calls.find(context => context.playerId === 'bot4')?.information?.some(row => row.text.includes('grimoire.displayed') && row.text.includes('"role":"imp"'))).toBe(true);
  expect(calls.filter(context => context.playerId !== 'bot4').every(context => !JSON.stringify(context.information).includes('grimoire.displayed'))).toBe(true);
});

it('confirms a dead bot vote through its own account and never invents another seat consent', async () => {
  const f = await fixture(); await f.day();
  await f.command('storytellerKill', { target: 3 }); await f.pump(3);
  await f.command('nominations'); await f.pump(4); await f.hostQuestions(); await f.pump(3);
  await f.command('startVote'); await f.pump(4);
  const vote = (await f.application.snapshot(f.humans[2]!, f.roomId)).game!.voting!;
  expect(vote.ballots.find(ballot => ballot.seat === 3)).toMatchObject({ raised: true, useDeadVote: true });
  expect(f.submissions.filter(row => row.request.type === 'vote.set' && row.actor === 'bot3')).toHaveLength(1);
});

it('offers a dead Moonchild its public choice only on the first day after death', async () => {
  let offers = 0;
  const f = await fixture({ ...silent, decide: (context, question, options) => {
    if (question.kind === 'ability' && question.id === 'moonchild') { offers++; return new Promise<never>(() => {}); }
    return silent.decide(context, question, options);
  } }, ['soldier', 'moonchild', 'recluse', 'baron', 'imp']);
  await f.day();
  await f.command('storytellerKill', { target: 2 });
  await f.pump(3);
  expect(offers).toBe(1);
  await f.day();
  expect(offers).toBe(1);
});

it('prefers living night targets during model failure so a demon cannot repeatedly choose a corpse', async () => {
  const f = await fixture({ ...silent, decide: async (context, question) => {
    if (question.kind === 'choosePlayers') throw new Error('offline');
    return silent.decide(context, question);
  } });
  await f.day(); await f.command('storytellerKill', { target: 1 }); await f.pump(3);
  await f.command('enterNight');
  for (let step = 0; step < 30; step++) { await f.hostQuestions(); await f.pump(); }
  const game = (await f.application.snapshot(f.humans[4]!, f.roomId)).game!;
  expect(game.actions.find(action => action.actorSeat === 5 && action.night === 2)?.targets).toEqual([2]);
});

it('uses a legal fallback after a nonresponsive night model reaches its original budget', async () => {
  const calls: { signal: PlayerCallOptions['signal']; resolve: () => void }[] = [];
  const f = await fixture({ ...silent, decide: (context, question, options) => {
    if (question.kind !== 'choosePlayers') return silent.decide(context, question, options);
    return new Promise(resolve => { calls.push({ signal: options?.signal, resolve: () => resolve(result(context, question.id, intent(question))) }); });
  } }, undefined, true);
  await f.pump(); f.advance(2000); await f.pump(5);
  expect(calls).toHaveLength(1);
  f.advance(30_000); await f.pump(8);
  expect(calls[0]!.signal?.aborted).toBe(true);
  expect(calls).toHaveLength(1);
  expect((await f.application.snapshot(f.humans[3]!, f.roomId)).game?.actions[0]?.targets).toEqual([1]);
  calls[0]!.resolve(); await f.pump(3);
  expect(f.submissions.filter(row => row.request.type === 'decision.answer')).toHaveLength(1);
});

it('remembers recipient-authorized messages arriving before the first controller tick', async () => {
  const calls: PlayerContext[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => { calls.push(context); return result(context, opportunity.id, { kind: 'silent' }); } });
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'direct', peerAccountId: 'bot2', body: 'early private for two' });
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: 'early public for everyone' });
  await f.day(); f.advance(2000); await f.pump(3);
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: '3号，你之前看到了什么？' });
  f.advance(2000); await f.pump(3);
  expect(calls.some(context => context.playerId === 'bot2' && context.chat?.some(row => row.body === 'early private for two'))).toBe(true);
  expect(calls.every(context => context.playerId === 'bot2' || !JSON.stringify(context).includes('early private for two'))).toBe(true);
  expect(calls.some(context => context.playerId === 'bot3' && context.chat?.some(row => row.body === 'early public for everyone'))).toBe(true);
});

it('replies privately to a human at night without turning bot conversations into reply loops', async () => {
  const f = await fixture({ ...silent, speak: async (context, opportunity) => result(context, opportunity.id,
    opportunity.kind === 'reply' ? { kind: 'direct', peerId: opportunity.peerId, body: 'night private response' } : { kind: 'silent' }) });
  await f.command('enterNight');
  for (let step = 0; step < 25; step++) { await f.hostQuestions(); await f.pump(); }
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'direct', peerAccountId: 'bot2', body: 'night question' });
  f.advance(2000); await f.pump(4);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toMatchObject([{ actor: 'bot2', request: { payload: { channel: 'direct', peerAccountId: 'human', body: 'night private response' } } }]);
  await f.send(f.humans[2]!, 'chat.send', { roomId: f.roomId, channel: 'direct', peerAccountId: 'bot2', body: 'another bot private message' });
  f.advance(2000); await f.pump(4);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1);
});
it('delivers grouped bubbles once with spacing and holds tails while the human types', async () => {
  const f = await fixture({ ...silent, speak: async (context, opportunity) => result(context, opportunity.id, { kind: 'public', body: '第一句', followUps: ['第二句', '第三句'] }) });
  await f.day();
  const bubbles = () => f.submissions.filter(row => row.request.type === 'chat.send');
  expect(bubbles()).toHaveLength(1);
  f.controller.noteHumanTyping(); f.advance(3000); await f.pump(3);
  expect(bubbles()).toHaveLength(1);
  f.advance(2000); await Promise.all([f.controller.tick(), f.controller.tick()]);
  expect(bubbles()).toHaveLength(2);
  f.advance(2000); await f.pump(3);
  expect(bubbles()).toHaveLength(3);
});

it('cancels unsent group tails when the human speaks', async () => {
  let calls = 0;
  const contexts: PlayerContext[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => { calls++; contexts.push(context); return result(context, opportunity.id, calls === 1 ? { kind: 'public', body: '第一句', followUps: ['旧尾句'] } : { kind: 'silent' }); } });
  await f.day();
  await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: '先等等' });
  f.advance(10000); await f.pump(4);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1);
  expect(contexts.some(context => context.chat?.some(message => message.body === '第一句'))).toBe(true);
  expect(contexts.every(context => context.chat?.every(message => message.body !== '旧尾句'))).toBe(true);
});

it('hands one public question to its addressee only after the final bubble and stops at one answer', async () => {
  const calls: string[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => {
    calls.push(context.playerId);
    return result(context, opportunity.id, context.playerId === 'bot2' ? { kind: 'public', body: '我有个问题', followUps: ['3 号，你昨晚知道什么？'] } : { kind: 'public', body: '2 号，你怎么看？' });
  } });
  await f.day(); expect(calls).toEqual(['bot2']);
  f.advance(2000); await f.pump(); expect(calls).toEqual(['bot2']);
  await f.pump(3); expect(calls).toEqual(['bot2', 'bot3']);
  f.advance(5000); await f.pump(4); expect(calls).toEqual(['bot2', 'bot3']);
});

it.each(['3 号、4 号，你们知道什么？', '13 号，你知道什么？', '3 号，我先说完。', '有人相信3号吗？', '谁能解释3号的发言？'])('does not route an ambiguous or non-question AI message: %s', async body => {
  const calls: string[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => { calls.push(context.playerId); return result(context, opportunity.id, { kind: 'public', body }); } });
  await f.day(); f.advance(5000); await f.pump(4);
  expect(calls).toEqual(['bot2']);
});

it('drops old tails at a stage change', async () => {
  const f = await fixture({ ...silent, speak: async (context, opportunity) => result(context, opportunity.id, { kind: 'public', body: '第一句', followUps: ['旧尾句'] }) });
  await f.day(); await f.command('nominations'); f.advance(2000); await f.pump();
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1);
});
it('drops the rest of a group after an uncertain send failure without retrying', async () => {
  const f = await fixture({ ...silent, speak: async (context, opportunity) => result(context, opportunity.id, { kind: 'public', body: '第一句', followUps: ['不得重试'] }) });
  const original = f.application.request;
  f.application.request = async (actor, request) => {
    const value = await original(actor, request);
    if (request.type === 'chat.send') throw new Error('unknown delivery result');
    return value;
  };
  await f.day(); f.advance(10000); await f.pump(5);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1);
});

it('routes a display name followed by Chinese punctuation to exactly one respondent', async () => {
  const calls: string[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => {
    calls.push(context.playerId); return result(context, opportunity.id, context.playerId === 'bot2' ? { kind: 'public', body: 'bot3，你昨晚知道什么？' } : { kind: 'silent' });
  } });
  await f.day(); await f.pump(4); expect(calls).toEqual(['bot2', 'bot3']);
});

it('cancels remaining bubbles on disposal even when repeatedly ticked', async () => {
  const f = await fixture({ ...silent, speak: async (context, opportunity) => result(context, opportunity.id, { kind: 'public', body: '第一句', followUps: ['旧尾句'] }) });
  await f.day(); f.controller.dispose(); f.advance(10000); await f.pump(4);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1);
});
it('does not attach a general question to a declarative mention in a different sentence', async () => {
  const calls: string[] = [];
  const f = await fixture({ ...silent, speak: async (context, opportunity) => { calls.push(context.playerId); return result(context, opportunity.id, { kind: 'public', body: '3号已经退水。', followUps: ['还有人想说话吗？'] }); } });
  await f.day(); f.advance(2000); await f.pump(5); expect(calls).toEqual(['bot2']);
});
it.each(['typing', 'message'] as const)('rechecks %s arriving during the final first-bubble refresh', async kind => {
  let generated = false, reads = 0;
  const f = await fixture({ ...silent, speak: async (context, opportunity) => {
    if (generated) return result(context, opportunity.id, { kind: 'silent' });
    generated = true; return result(context, opportunity.id, { kind: 'public', body: '旧草稿' });
  } });
  const snapshot = f.application.snapshot;
  f.application.snapshot = async (actor, roomId) => {
    const value = await snapshot(actor, roomId);
    if (generated && actor.id === 'bot2' && ++reads === 4) {
      if (kind === 'typing') f.controller.noteHumanTyping();
      else await f.send(f.humans[0]!, 'chat.send', { roomId: f.roomId, channel: 'public', body: '新证据' });
    }
    return value;
  };
  await f.day();
  expect(reads).toBeGreaterThanOrEqual(4);
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(0);
  if (kind === 'typing') { f.advance(5000); await f.pump(); expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1); }
});
it('honors a shortened deadline without requiring a stage change', async () => {
  const f = await fixture({ ...silent, speak: async (context, opportunity) => result(context, opportunity.id, { kind: 'public', body: '第一句', followUps: ['过期尾句'] }) });
  await f.day();
  const snapshot = f.application.snapshot;
  f.application.snapshot = async (actor, roomId) => {
    const value = await snapshot(actor, roomId);
    return value.game ? { ...value, game: { ...value.game, phaseDeadline: 1000001 } } : value;
  };
  f.advance(2000); await f.controller.tick();
  expect(f.submissions.filter(row => row.request.type === 'chat.send')).toHaveLength(1);
});


it('preserves separate open questions from two humans while ignoring public agreement', async () => {
  const questions: string[] = [];
  const f = await fixture({ ...silent, async speak(context, opportunity) {
    if (opportunity.id.startsWith('open-question:')) questions.push(opportunity.id);
    return silent.speak(context, opportunity);
  } }, undefined, false, 90, true);
  await f.day();
  const ask = (sender: AccountProfileDto, body: string) => f.send(sender, 'chat.send', {roomId: f.roomId, channel: 'public', body});
  await ask(f.humans[0]!, '大家都说过了，我也同意这个判断。');
  await f.pump(); f.advance(8000); await f.pump(3);
  expect(questions).toHaveLength(0);
  await ask(f.humans[0]!, '谁能说说当时收到的消息？');
  await ask(f.host, '还有人能核对一下顺序吗？');
  await f.pump();
  for (let i = 0; i < 5; i++) { f.advance(3500); await f.pump(3); }
  expect(questions).toHaveLength(2);
  expect(new Set(questions).size).toBe(2);
});
