import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { AI_AVATAR_IDS } from '@ticktale/content/ai-avatars';
import { AI_PLAYER_NICKNAMES } from '@ticktale/content/ai-nicknames';
import { afterEach, expect, it, vi } from 'vitest';
import { createOfficialRegistry, troubleBrewingCatalogue } from '@ticktale/characters';
import { createCredentialCipher } from '@ticktale/accounts';
import { fileURLToPath } from 'node:url';
import { parsePlayerTiming, playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { createReleaseGate } from '../../src/infrastructure/release-gate.js';
import type { RoomView } from '@ticktale/room';
import * as roomPlayers from '../../src/application/ai-player/runtime/room-ai-players.js';
import { createRoomAiRuntime, seatPersona, type RoomPlayerBinding } from '../../src/application/ai-player/runtime/room-ai-runtime.js';
import { loadRoomPlayerContent, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import type { AccountId } from '@ticktale/core';

import { createInMemoryAdmissionPluginStateRepository, createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore } from '@ticktale/persistence';
import { clientRequestSchema, PROTOCOL_VERSION, type AccountProfileDto, type ClientRequest, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../../src/application/create-application.js';
import { createAccountServices } from '../../src/application/accounts/services.js';

const host: AccountProfileDto = { id: 'host', username: 'host', email: 'host@example.com', displayName: '房主',
  role: 'user', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, recordsVisibility: 'private', tutorialSeen: true, createdAt: 0 };
const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
let cleanup: (() => void | Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });

it('produces the same bundle fingerprint from loaded content and the release artifact', async () => {
  const root = new URL('../../../../', import.meta.url);
  const { describePlayerBundle } = await import(new URL('scripts/ai-release.mjs', root).href);
  expect(roomPlayerBundle(content, playerTiming)).toMatchObject(await describePlayerBundle(fileURLToPath(root)));
  const reordered = { ...playerTiming, typingPauseMs: 5000, speechDelaysMs: {
    ...Object.fromEntries(Object.entries(playerTiming.speechDelaysMs).reverse()),
  } } as typeof playerTiming;
  expect(roomPlayerBundle(content, reordered)).toEqual(roomPlayerBundle(content, parsePlayerTiming(reordered)));
  expect(readServerConfig({ TICKTALE_PLAYER_INPUT_CAPACITY_CHARS: '65000' }).inputCapacityChars).toBe(65000);
  expect(readServerConfig({}).inputCapacityChars).toBeUndefined();
  expect(() => readServerConfig({ TICKTALE_PLAYER_INPUT_CAPACITY_CHARS: '0' })).toThrow();
});

it('pins a seat to its stored persona and falls back to a random one for unknown ids', () => {
  const cards = content.personas.cards;
  expect(seatPersona(cards, 'timid-canary', () => 0)).toBe(cards['timid-canary']);
  const fallback = seatPersona(cards, 'retired-persona', () => 0);
  expect(Object.values(cards)).toContain(fallback);
  expect(seatPersona(cards, undefined, () => 0)).toBe(Object.values(cards)[0]);
});

it('drives only explicitly bound ordinary room seats with the starting host, and closes each room once', async () => {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(),
    createMemoryRecordRepositories(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    { sessionTtlMs: 60000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(),
      bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository(), aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 2)) });
  const preset = await services.aiPresets.create({ name: 'fixture', baseUrl: 'https://unused.invalid' });
  await services.aiSettings.update(host.id as AccountId, [{ id: 'test', presetId: preset.id, model: 'test', apiKey: 'test' }]);
  const createRoomPlayer = vi.fn(() => ({ speak: vi.fn(), decide: vi.fn() }));
  const onRoomUsage = vi.fn();
  const drivers = vi.spyOn(roomPlayers, 'createRoomAiPlayers');
  const runtime = createApplication(services, 'session', { manualClock: true, playerContent: content, createRoomPlayer, onRoomUsage,
    storytellerFetch: async () => { throw Error('Unexpected storyteller request'); },
    playerTiming: { speechDelaysMs: { opening: [11, 12] } } });
  cleanup = runtime.dispose;
  const send = (type: ClientRequest['type'], payload: unknown) => runtime.application.request(host,
    clientRequestSchema.parse({ kind: 'request', version: PROTOCOL_VERSION, requestId: crypto.randomUUID(), type, payload }));
  const room = await send('room.create', { title: '混合房间', roomKey: 'test-key', seatCount: 5, memberLimit: 8 }) as RoomViewDto;
  const roomId = room.id;
  await send('room.chooseStoryteller', { roomId, kind: 'ai' });
  await send('room.setScript', { roomId, script: {
    id: 'trouble-brewing', name: '暗流涌动', roles: troubleBrewingCatalogue.map(role => role.id), minPlayers: 5, maxPlayers: 15,
  } });
  await send('room.sit', { roomId, seat: 3 });
  await expect(send('game.start', { roomId })).rejects.toMatchObject({ code: 'unfilled-seats' });
  expect(onRoomUsage).not.toHaveBeenCalled();
  const filled = await send('room.fillAiSeats', { roomId }) as RoomViewDto;
  const bots = filled.members.filter(member => member.ai);
  expect(bots.map(member => member.seat).sort()).toEqual([1, 2, 4, 5]);
  expect(new Set(bots.map(member => member.aiAvatarId)).size).toBe(4);
  for (const bot of bots) expect(AI_AVATAR_IDS).toContain(bot.aiAvatarId);
  expect(new Set(bots.map(member => member.displayName)).size).toBe(4);
  for (const bot of bots) expect(AI_PLAYER_NICKNAMES).toContain(bot.displayName);
  const listed = await send('session.get', { roomId }) as { personas: { id: string; nickname: string }[] };
  expect(listed.personas).toEqual(Object.values(content.personas.cards).map(({ id, nickname }) => ({ id, nickname })));
  for (const bot of bots) expect(listed.personas.some(persona => persona.id === bot.personaId)).toBe(true);
  expect(createRoomPlayer).not.toHaveBeenCalled();
  await send('room.setAiSpeech', { roomId, preset: 'relaxed', publicGap: { minSeconds: 7, maxSeconds: 8 } });
  await send('game.start', { roomId });
  expect(drivers.mock.lastCall?.[0].timing).toMatchObject({
    ambientTurnsPerDay: 20, optionalRequestsPerDay: 120, publicGapMs: [7000, 8000],
    speechDelaysMs: { opening: [11, 12], proactive: [2000, 4000] },
  });
  drivers.mockRestore();
  await vi.waitFor(() => expect(createRoomPlayer).toHaveBeenCalledTimes(4));
  for (const bot of bots) expect(createRoomPlayer).toHaveBeenCalledWith(expect.objectContaining({ ownerId: host.id, memberId: bot.accountId, roomId }));
  await runtime.tick();
  expect(createRoomPlayer).toHaveBeenCalledTimes(4);
  await Promise.all([runtime.dispose(), runtime.dispose()]);
  expect(onRoomUsage).toHaveBeenCalledTimes(1);
  expect(onRoomUsage).toHaveBeenCalledWith(expect.objectContaining({ roomId, reason: 'shutdown', requests: 0 }));
});

const aiRoom = (count: number): RoomView => ({
  id: String(count) as RoomView['id'], hostId: 'owner' as AccountId, storyteller: { kind: 'ai' }, title: 'test',
  status: 'playing', seatCount: count, memberLimit: count + 1, spectatorVisibility: 'public', version: 1,
  createdAt: 0, updatedAt: 0, members: Array.from({ length: count }, (_, i) => ({
    accountId: ('ai-' + i) as AccountId, joinedAt: 0, displayName: 'AI ' + i, ai: true, seat: i + 1,
  })),
});

it('isolates the driver timing and physical budgets of simultaneous six and ten AI games', async () => {
  const drivers = vi.spyOn(roomPlayers, 'createRoomAiPlayers');
  const runtime = createRoomAiRuntime({
    now: () => 0, content, onFailure: vi.fn(),
    application: { snapshot: vi.fn(), bindSeatActions: vi.fn(), bindSeatChat: vi.fn(),
      bindSeatHistory: vi.fn(), subscribeChatEvents: () => () => {} },
    createPlayer: () => ({ speak: vi.fn(), decide: vi.fn() }),
  });
  cleanup = runtime.dispose;
  runtime.start(aiRoom(6), 'six', ['imp']);
  runtime.start(aiRoom(10), 'ten', ['imp'], { preset: 'brisk' });
  const [six, ten] = drivers.mock.calls.map(([options]) => options);
  drivers.mockRestore();
  expect(six!.timing).toMatchObject({ ambientTurnsPerDay: 30, optionalRequestsPerDay: 150, publicGapMs: [2500, 4500] });
  expect(ten!.timing).toMatchObject({ ambientTurnsPerDay: 60, optionalRequestsPerDay: 250, publicGapMs: [1800, 3200] });
  expect(six!.budget.availableOptionalSlots()).toBe(2);
  expect(ten!.budget.availableOptionalSlots()).toBe(4);
  const release = ten!.budget.reserve('ai-0', 1, 'public-chat', 'attempt', { estimatedInputTokens: 1, maxOutputTokens: 1 });
  expect(typeof release).toBe('function');
  expect(ten!.budget.availableOptionalSlots()).toBe(3);
  expect(six!.budget.availableOptionalSlots()).toBe(2);
  if (release) release();
});

it.each([1, 2])('starts seven and ten AI seats under a host total concurrency cap of %i', async cap => {
  const createPlayer = vi.fn((_binding: RoomPlayerBinding) => ({ speak: vi.fn(), decide: vi.fn() }));
  const runtime = createRoomAiRuntime({
    now: () => 0, content, onFailure: vi.fn(), createPlayer, timing: { maxConcurrentRequests: cap },
    application: { snapshot: vi.fn(), bindSeatActions: vi.fn(), bindSeatChat: vi.fn(),
      bindSeatHistory: vi.fn(), subscribeChatEvents: () => () => {} },
  });
  cleanup = runtime.dispose;
  for (const count of [7, 10]) {
    const gameId = 'game-' + count;
    runtime.start(aiRoom(count), gameId, ['imp']);
    const bindings = createPlayer.mock.calls.map(([binding]) => binding).filter(binding => binding.gameId === gameId);
    expect(bindings).toHaveLength(count);
    const reserve = (index: number) => bindings[index]!.reserveAttempt('public-chat', 'attempt-' + index,
      { estimatedInputTokens: 1, maxOutputTokens: 1 }, bindings[index]!.signal);
    const slots = await Promise.all(Array.from({ length: cap }, (_, index) => reserve(index)));
    expect(slots.every(slot => typeof slot === 'function')).toBe(true);
    expect(await reserve(cap)).toBe(false);
    for (const release of slots) if (release) release();
  }
});

it.each(['ordinary', 'simulator'] as const)('keeps %s release ownership until both player and storyteller physical receipts settle', async scope => {
  const gate = createReleaseGate({ now: () => 0 });
  const lane = gate.games(scope);
  const bindings: RoomPlayerBinding[] = [];
  const summaries: import('../../src/application/rooms/room-game-usage.js').RoomGameUsageSummary[] = [];
  const unsubscribe = vi.fn();
  const runtime = createRoomAiRuntime({ now: () => 0, content, onFailure: vi.fn(), onUsage: value => summaries.push(value),
    application: { snapshot: vi.fn(), bindSeatActions: vi.fn(), bindSeatChat: vi.fn(), bindSeatHistory: vi.fn(),
      subscribeChatEvents: () => unsubscribe },
    createPlayer: binding => { bindings.push(binding); return { speak: vi.fn(), decide: vi.fn() }; },
  });
  cleanup = runtime.dispose;
  const view: RoomView = { id: 'room' as RoomView['id'], hostId: 'owner' as AccountId,
    storyteller: {kind:'ai'}, title:'test', status:'playing', seatCount:5, memberLimit:8,
    spectatorVisibility:'public', version:1, createdAt:0, updatedAt:0,
    members: [{accountId: 'bot' as AccountId, joinedAt:0, displayName:'小钟', ai:true, seat:3}] };
  const ids = ['imp', 'unknown-public-id'];
  lane.start('g1');
  runtime.start(view, 'g1', ids);
  runtime.start(view, 'g1', ids);
  expect(bindings).toHaveLength(1);
  expect(bindings[0]).toMatchObject({ ownerId: 'owner', gameId: 'g1', scriptRoleIds: ids, scriptRoles: [{ id: 'imp' }] });
  const player = bindings[0]!.onRequest({ model:'m', task:'vote', attempt:'initial' });
  const host = runtime.storytellerBinding(view.id, 'g1')!.observe('storyteller', 1)({ model:'m', task:'storyteller', attempt:'initial' });
  const retiring = runtime.stop(view.id, 'g1', 'finished').then(() => lane.stop('g1'));
  runtime.start(view, 'g2', ids);
  expect(bindings[0]!.signal.aborted).toBe(true);
  expect(bindings[1]!.signal.aborted).toBe(false);
  player({usage:{ inputTokens:17, outputTokens:3 }, durationMs:10});
  vi.useFakeTimers();
  try { await vi.advanceTimersByTimeAsync(2000); } finally { vi.useRealTimers(); }
  expect(gate.status().active[scope]).toBe(1);
  expect(summaries).toEqual([]);
  host({ usage:null, durationMs:2100 });
  await retiring;
  expect(gate.status().active[scope]).toBe(0);
  await runtime.dispose();
  expect(unsubscribe).toHaveBeenCalledTimes(2);
  expect(summaries.map(row => [row.gameId,row.requests,row.inputTokens])).toEqual([['g1',2,17],['g2',0,0]]);
});
