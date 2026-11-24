import { afterEach, expect, it, vi } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { standardScript } from '../src/application/roles.js';
import { createCredentialCipher } from '@ticktale/accounts';
import { readFileSync } from 'node:fs';
import type { RoomView } from '@ticktale/room';
import { createRoomAiRuntime, type RoomPlayerBinding } from '../src/ai-player/runtime/room-ai-runtime.js';
import { loadPlayerPresets } from '../src/ai-player/runtime/player-presets.js';
import type { AccountId } from '@ticktale/core';
import { createLlmPlayer } from '@ticktale/llm';
import { createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository,
  createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore } from '@ticktale/persistence';
import { clientRequestSchema, PROTOCOL_VERSION, type AccountProfileDto, type ClientRequest, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../src/application/create-application.js';
import { createAccountServices } from '../src/composition/services.js';

const host: AccountProfileDto = { id: 'host', username: 'host', email: 'host@example.com', displayName: '房主',
  role: 'user', avatar: null, avatarFrameId: null, bubbleThemeId: null, recordsVisibility: 'private', createdAt: 0 };
let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; });

it('drives only explicitly bound ordinary room seats with the starting host, and closes each room once', async () => {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(),
    createInMemoryGameStatsRepository(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    { sessionTtlMs: 60000, aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 2)) });
  const preset = await services.aiPresets.create({ name: 'fixture', baseUrl: 'https://unused.invalid' });
  await services.aiSettings.update(host.id as AccountId, [{ id: 'test', presetId: preset.id, model: 'test', apiKey: 'test' }]);
  const createRoomPlayer = vi.fn(() => createLlmPlayer({ loadCredentials: async () => [] }));
  const onRoomUsage = vi.fn();
  const runtime = createApplication(services, 'session', { manualClock: true, createRoomPlayer, onRoomUsage });
  cleanup = runtime.dispose;
  const send = (type: ClientRequest['type'], payload: unknown) => runtime.application.request(host,
    clientRequestSchema.parse({ kind: 'request', version: PROTOCOL_VERSION, requestId: crypto.randomUUID(), type, payload }));
  const room = await send('room.create', { title: '混合房间', roomKey: 'test-key', seatCount: 5, memberLimit: 8 }) as RoomViewDto;
  const roomId = room.id;
  await send('room.chooseStoryteller', { roomId, kind: 'ai' });
  await send('room.setScript', { roomId, script: standardScript(createOfficialRegistry()) });
  await send('room.sit', { roomId, seat: 3 });
  await expect(send('game.start', { roomId })).rejects.toMatchObject({ code: 'unfilled-seats' });
  expect(onRoomUsage).not.toHaveBeenCalled();
  const filled = await send('room.fillAiSeats', { roomId }) as RoomViewDto;
  const bots = filled.members.filter(member => member.ai);
  expect(bots.map(member => member.seat).sort()).toEqual([1, 2, 4, 5]);
  expect(createRoomPlayer).not.toHaveBeenCalled();
  await send('game.start', { roomId });
  await vi.waitFor(() => expect(createRoomPlayer).toHaveBeenCalledTimes(4));
  for (const bot of bots) expect(createRoomPlayer).toHaveBeenCalledWith(expect.objectContaining({ ownerId: host.id, memberId: bot.accountId, roomId }));
  await runtime.tick();
  expect(createRoomPlayer).toHaveBeenCalledTimes(4);
  runtime.dispose(); runtime.dispose();
  expect(onRoomUsage).toHaveBeenCalledTimes(1);
  expect(onRoomUsage).toHaveBeenCalledWith(expect.objectContaining({ roomId, reason: 'shutdown', requests: 0 }));
});

it('pins each live game, isolates delayed receipts and recovers a bad configuration without duplicating seats', () => {
  const bindings: RoomPlayerBinding[] = [];
  const summaries: import('../src/application/services/room-game-usage.js').RoomGameUsageSummary[] = [];
  let release = 'one';
  const unsubscribe = vi.fn();
  const runtime = createRoomAiRuntime({ now: () => 0, onFailure: vi.fn(), onUsage: value => summaries.push(value),
    application: { snapshot: vi.fn(), request: vi.fn(), subscribeChatEvents: () => unsubscribe },
    createPlayer: binding => { bindings.push(binding); return createLlmPlayer({loadCredentials: async () => []}); },
    readPresets: () => loadPlayerPresets({ read: url => {
      const raw = readFileSync(url, 'utf8');
      if (!url.pathname.endsWith('/manifest.json')) return raw;
      if (release === 'broken') return '{';
      return JSON.stringify({...JSON.parse(raw), version: release});
    } }),
  });
  cleanup = runtime.dispose;
  const view = (id: string, owner: string): RoomView => ({ id: id as RoomView['id'], hostId: owner as AccountId, storyteller: {kind:'human', accountId:owner as AccountId},
    title:'test', status:'playing', seatCount:5, memberLimit:8, spectatorVisibility:'public', version:1, createdAt:0, updatedAt:0,
    members: [{accountId: (id + '-bot') as AccountId, joinedAt:0, displayName:'小钟', ai:true, seat:3}] });
  const a = view('room-a', 'owner-a'), b = view('room-b', 'owner-b');
  runtime.start(a, 'a1'); runtime.start(a, 'a1');
  const receipt = bindings[0]!.onRequest({model:'m', task:'vote', attempt:'initial'});
  release = 'two';
  runtime.start(b, 'b1');
  release = 'broken';
  runtime.start(a, 'a2');
  runtime.start(a, 'a1'); runtime.stop(a.id, 'a1', 'finished');
  expect(runtime.storytellerBinding(a.id, 'a1')).toBeUndefined();
  expect(runtime.storytellerBinding(a.id, 'a2')).toBeDefined();
  expect(bindings.map(row => [row.gameId,row.ownerId,row.signal.aborted])).toEqual([
    ['a1','owner-a',true], ['b1','owner-b',false], ['a2','owner-a',false],
  ]);
  receipt({usage:{inputTokens:17,outputTokens:3}, durationMs:2});
  runtime.dispose(); runtime.dispose();
  expect(unsubscribe).toHaveBeenCalledTimes(3);
  expect(summaries.map(row => [row.gameId,row.presets?.version,row.requests,row.inputTokens])).toEqual([
    ['a1','one',1,17], ['b1','two',0,0], ['a2','two',0,0],
  ]);
});
