import { afterEach, expect, it, vi } from 'vitest';
import { createCredentialCipher } from '@ticktale/accounts';
import type { AccountId, RandomSource } from '@ticktale/core';
import { createLlmPlayer, type PlayerContext } from '@ticktale/llm';
import { createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore } from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, type AccountProfileDto, type ClientRequest, type SoloGameState } from '@ticktale/protocol';
import { createAccountServices } from '../src/composition/services.js';
import { createApplication } from '../src/application/create-application.js';
import { createSoloGameService } from '../src/application/services/solo-game.js';
import type { SoloGameUsageSummary } from '../src/application/services/solo-game-usage.js';
import type { OperationFailure } from '@ticktale/communication';

const owner: AccountProfileDto = { id: 'owner', username: 'owner', displayName: '真人', email: 'owner@example.com', avatar: null,
  createdAt: 0, recordsVisibility: 'private', role: 'user' };
const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach(dispose => dispose()); vi.unstubAllGlobals(); });
const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => [...items] };

async function fixture(configured = true) {
  let clock = Date.now();
  const usageSummaries: SoloGameUsageSummary[] = [];
  let failureListener: ((failure: OperationFailure) => void) | undefined;
  const contexts: PlayerContext[] = [];
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60000,
      aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(),
      aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 7)) });
  if (configured) {
    const preset = await services.aiPresets.create({ name: '测试模型', baseUrl: 'https://model.example/chat/completions' });
    await services.aiSettings.update(owner.id as AccountId, [{ id: 'main', presetId: preset.id, apiKey: 'test', model: 'test' }]);
  }
  vi.stubGlobal('fetch', async (_url: string, input: { body: string }) => {
    const prompt = (JSON.parse(input.body).messages as { content: string }[])[1]!.content;
    let answer: unknown;
    if (prompt.startsWith('{')) {
      const { context, task } = JSON.parse(prompt);
      contexts.push(context);
      if ('reason' in task) answer = task.kind === 'public' ? { kind: 'public', body: '我想核对大家的线索。' }
        : { kind: 'direct', peerId: task.peerId ?? task.peerIds[0], body: '收到，我们结合公开信息判断。' };
      else if (task.kind === 'nominate') answer = context.day <= 1 ? { kind: 'skip' }
        : { kind: 'nominate', targetSeat: task.candidates.includes(5) ? 5 : task.candidates[0] };
      else if (task.kind === 'vote') answer = { kind: 'vote', raised: task.canRaise && (!task.isDead || task.deadVoteAvailable),
        useDeadVote: task.canRaise && task.isDead && task.deadVoteAvailable };
      else if (task.kind === 'ability') answer = { kind: 'skip' };
      else if (task.kind === 'choosePlayers') answer = { kind: 'choosePlayers', seats: task.candidates.slice(0, task.min) };
      else if (task.kind === 'chooseRole') answer = { kind: 'chooseRole', roleId: task.candidates[0] };
      else if (task.kind === 'chooseAlignment') answer = { kind: 'chooseAlignment', alignment: task.candidates[0] };
      else throw new Error(`Unexpected player task ${task.kind}`);
    } else answer = JSON.parse(prompt.split('示例信封：\n')[1]!.split('\n')[0]!).answer;
    return { ok: true, status: 200, json: async () => ({ usage: { prompt_tokens: 10, completion_tokens: 2 }, choices: [{ message: { content: JSON.stringify({ answer }) } }] }) };
  });
  const service = createSoloGameService({ now: () => clock, manualClock: true,
    createRuntime: (now, onRoomUsage) => {
      const runtime = createApplication(services, 'session', { now, random, manualClock: true, recordGame: false,
        onRoomUsage, playerRandom: () => 0, playerTiming: { delaysMs: { opening: [0, 0], proactive: [0, 0], mentioned: [0, 0], reply: [0, 0], defense: [0, 0] },
      publicGapMs: [0, 0], publicCooldownMs: [0, 0], directCooldownMs: [0, 0], humanPauseMs: 0 },
        createRoomPlayer: binding => createLlmPlayer({ loadCredentials: () => services.aiSettings.credentials(binding.ownerId as AccountId), now, onRequest: binding.onRequest }) });
      const subscribe = runtime.application.subscribeFailures;
      runtime.application.subscribeFailures = listener => { failureListener = listener; return subscribe(listener); };
      return runtime;
    },
    onUsage: summary => usageSummaries.push(summary),
  });
  cleanup.push(() => service.dispose());
  const run = (state: SoloGameState, type: ClientRequest['type'], payload: Record<string, unknown> = {}) => service.operate(owner, state.id, {
    type: 'request', request: clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(),
      type, payload: { roomId: state.snapshot.room.id, ...payload } }),
  });
  const step = async () => { clock += 1000; await service.tick(); await new Promise<void>(resolve => setImmediate(resolve)); };
  return { service, services, contexts, run, step, usageSummaries, injectFailure: (failure: OperationFailure) => failureListener?.(failure) };
}

it('keeps owner operation failures available while usage checks the lifecycle in background', async () => {
  const f = await fixture(); const state = (await f.service.create(owner)).state!;
  await f.run(state, 'game.start');
  f.injectFailure({ actorId: owner.id, roomId: state.snapshot.room.id, requestId: 'late-failure',
    error: { code: 'invalid-game', message: 'test async operation failed' } });
  await f.step();
  await expect(f.service.mine(owner)).rejects.toMatchObject({ code: 'invalid-game' });
});

it('does not report a game that never passed start validation', async () => {
  const f = await fixture(); const state = (await f.service.create(owner)).state!;
  await expect(f.run(state, 'game.start', { configuration: { seatCount: 5, script: state.snapshot.setup.script,
    times: { night: 45, chat: 60, nomination: 10, debate: 15, vote: 5 },
    rolePresets: ['chef', 'empath', 'soldier', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })) } })).rejects.toBeDefined();
  await f.service.operate(owner, state.id, { type: 'restart' });
  expect(f.usageSummaries).toHaveLength(0);
});

it('creates one owned fixed-seat game and rejects simulation identities and privileged commands', async () => {
  const f = await fixture(); const state = (await f.service.create(owner)).state!;
  expect(state.playerId).toBe(owner.id);
  expect(state.snapshot.room.members.find(member => member.accountId === owner.id)?.seat).toBe(1);
  expect(state.snapshot.room.members).toHaveLength(5);
  expect(state.snapshot.room.members.filter(member => member.ai)).toHaveLength(4);
  expect(state.snapshot.configuration).toBeUndefined();
  expect((await f.service.create(owner)).state?.id).toBe(state.id);
  const foreign = { ...owner, id: 'foreign' };
  await expect(f.service.operate(foreign, state.id, { type: 'snapshot' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(f.service.operate(owner, state.id, { type: 'snapshot', actorId: state.snapshot.room.members[1]!.accountId } as never))
    .rejects.toMatchObject({ code: 'invalid-request' });
  await expect(f.run(state, 'room.sit', { seat: 2 })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(f.run(state, 'game.command', { command: { type: 'forceEnd', winner: 'good', reason: '跳过' } }))
    .rejects.toMatchObject({ code: 'forbidden' });
  const next = (await f.service.operate(owner, state.id, { type: 'restart' })).state!;
  expect(next.id).not.toBe(state.id);
  await expect(f.service.operate(owner, state.id, { type: 'snapshot' })).rejects.toMatchObject({ code: 'room-not-found' });
});

it('requires saved model credentials before creating the AI-hosted game', async () => {
  const f = await fixture(false);
  await expect(f.service.create(owner)).rejects.toMatchObject({ code: 'ai-model-unavailable' });
  expect((await f.service.mine(owner)).state).toBeNull();
});

it('accepts owner public typing without returning or consuming chat state', async () => {
  const f = await fixture(); const state = (await f.service.create(owner)).state!;
  const before = (await f.service.mine(owner)).state!;
  const response = await f.service.operate(owner, state.id, { type: 'typing', channel: 'public' });
  expect(response).toEqual({ state: null, result: { accepted: true } });
  const after = (await f.service.mine(owner)).state!;
  expect(after.chatCursor).toBe(before.chatCursor);
  expect(after.chatEvents).toEqual(before.chatEvents);
  const foreign = { ...owner, id: 'foreign' };
  await expect(f.service.operate(foreign, state.id, { type: 'typing', channel: 'public' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(f.service.operate(owner, state.id, { type: 'typing', channel: 'public', body: 'private draft' } as never)).rejects.toMatchObject({ code: 'invalid-request' });
  await f.service.operate(owner, state.id, { type: 'restart' });
  await expect(f.service.operate(owner, state.id, { type: 'typing', channel: 'public' })).rejects.toMatchObject({ code: 'room-not-found' });
});

it('resizes only the AI roster and validates chat cursors before admitting writes', async () => {
  const f = await fixture(); let state = (await f.service.create(owner)).state!;
  state = (await f.run(state, 'room.setSeatCount', { seatCount: 7 })).state!;
  expect(state.snapshot.room.members).toHaveLength(7);
  state = (await f.run(state, 'room.setSeatCount', { seatCount: 5 })).state!;
  expect(state.snapshot.room.members).toHaveLength(5);
  expect(state.snapshot.room.members.find(member => member.accountId === owner.id)?.seat).toBe(1);
  await expect(f.service.operate(owner, state.id, { type: 'request', afterChat: 100,
    request: clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: 'bad-cursor', type: 'chat.send',
      payload: { roomId: state.snapshot.room.id, channel: 'public', body: '不能执行的请求' } }),
  })).rejects.toMatchObject({ code: 'invalid-request' });
});

it('closes every owner runtime even when one cleanup fails', async () => {
  const f = await fixture();
  const other = { ...owner, id: 'second-owner' };
  const preset = await f.services.aiPresets.create({ name: '第二模型', baseUrl: 'https://model.example/chat/completions' });
  await f.services.aiSettings.update(other.id as AccountId, [{ id: 'main', presetId: preset.id, apiKey: 'test', model: 'test' }]);
  const closed: number[] = []; let created = 0;
  const service = createSoloGameService({ manualClock: true,
    createRuntime: now => {
      const runtime = createApplication(f.services, 'session', { now, manualClock: true, recordGame: false, createRoomPlayer: () => createLlmPlayer({ loadCredentials: async () => [] }) });
      const index = created++;
      return { ...runtime, dispose() { runtime.dispose(); closed.push(index); if (index === 0) throw new Error('cleanup failed'); } };
    } });
  cleanup.push(() => service.dispose());
  await service.create(owner); await service.create(other);
  expect(() => service.dispose()).toThrow(AggregateError);
  expect(closed).toEqual([0, 1]);
});

it('lets the human play only their seat while model-driven bots reach natural settlement', async () => {
  const f = await fixture(); let state = (await f.service.create(owner)).state!;
  const record = vi.spyOn(f.services.gameStats, 'recordGame');
  await f.run(state, 'room.setScript', { script: { id: 'test', name: '暗流测试', roles: ['washerwoman', 'chef', 'empath', 'soldier', 'mayor', 'slayer', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 15 } });
  for (const [key, value] of [['chat', 60], ['nomination', 10], ['debate', 15], ['vote', 5]] as const) await f.run(state, 'room.setTime', { key, value });
  await f.run(state, 'game.start');
  let spoke = false, privatePeer = '', reachedDayTwo = false;
  const votes = new Set<string>();
  for (let attempt = 0; attempt < 900; attempt++) {
    await f.step(); state = (await f.service.mine(owner)).state!;
    const game = state.snapshot.game;
    if (!game) continue;
    expect(game.self?.seat).toBe(1);
    if (game.lifecycle !== 'ended') expect(game.players.every(player => player.role === undefined)).toBe(true);
    reachedDayTwo ||= game.dayNumber >= 2;
    for (const decision of game.decisions.filter(decision => decision.canAnswer)) {
      expect(decision.ownerSeat).toBe(1);
      if (decision.type === 'choosePlayer') await f.run(state, 'decision.answer', { decisionId: decision.id, answer: decision.candidates.slice(0, decision.min) });
    }
    if (game.phase === 'day' && !spoke) {
      await f.service.operate(owner, state.id, { type: 'typing', channel: 'public' });
      for (let tick = 0; tick < 4; tick++) await f.step();
      const duringTyping = (await f.service.mine(owner)).state!;
      expect(duringTyping.chatEvents.filter(event => event.entry.sender.accountId !== owner.id)).toHaveLength(0);
      privatePeer = state.snapshot.room.members.find(member => member.seat === 2)!.accountId;
      await f.run(state, 'chat.send', { channel: 'public', body: '我的公开线索需要核对。' });
      await f.run(state, 'chat.send', { channel: 'direct', peerAccountId: privatePeer, body: '仅二号看见的私密线索甲' });
      spoke = true;
    }
    if (game.voting && !votes.has(game.voting.id) && game.voting.order.includes(1)) {
      await f.run(state, 'vote.set', { voteId: game.voting.id, raised: true,
        useDeadVote: game.players.find(player => player.seat === 1)?.alive === false });
      votes.add(game.voting.id);
    }
    if (game.lifecycle === 'ended') break;
  }
  expect(state.snapshot.game?.verdict, JSON.stringify({ game: state.snapshot.game, calls: f.contexts.length })).toEqual({ winner: 'good', reason: 'all-demons-dead' });
  expect(reachedDayTwo).toBe(true); expect(votes.size).toBeGreaterThan(0);
  await f.service.mine(owner);
  expect(f.usageSummaries).toHaveLength(1);
  expect(f.usageSummaries[0]).toMatchObject({ reason: 'finished', coverage: 1 });
  expect(f.usageSummaries[0]!.requests).toBeGreaterThan(0);
  expect(f.usageSummaries[0]!.buckets.some(row => row.task === 'storyteller')).toBe(true);
  expect(f.usageSummaries[0]!.buckets.some(row => row.task === 'vote')).toBe(true);
  expect(f.usageSummaries[0]!.inputTokens).toBe(f.usageSummaries[0]!.requests * 10);
  await f.service.operate(owner, state.id, { type: 'restart' });
  expect(f.usageSummaries).toHaveLength(1);
  expect(f.contexts.some(context => context.playerId === privatePeer && JSON.stringify(context).includes('仅二号看见的私密线索甲'))).toBe(true);
  expect(f.contexts.filter(context => context.playerId !== privatePeer).every(context => !JSON.stringify(context).includes('仅二号看见的私密线索甲'))).toBe(true);
  expect(state.chatEvents.some(event => event.entry.sender.accountId !== owner.id)).toBe(true);
  expect(record).not.toHaveBeenCalled();
}, 30000);
