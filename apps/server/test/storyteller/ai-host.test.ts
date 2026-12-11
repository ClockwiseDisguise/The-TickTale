import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createCredentialCipher } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, snapshotSchema, type ClientRequest, type AccountProfileDto, type RoomViewDto } from '@ticktale/protocol';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createReleaseGate } from '../../src/infrastructure/release-gate.js';
import { createApplication } from '../../src/application/create-application.js';
import { createOfficialRegistry } from '@ticktale/characters';
import { standardScript } from '../../src/application/rooms/roles.js';

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => { await dispose?.(); dispose = undefined; vi.unstubAllGlobals(); });

it('connects an AI room to the saved model through the LLM package while the owner remains a player', async () => {
  const services = createAccountServices(
    createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    {
      sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository(), aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 7)),
    },
  );
  const preset = await services.aiPresets.create({ name: '测试模型', baseUrl: 'https://model.example.com/chat/completions' });
  const owner: AccountProfileDto = { id: 'owner', username: 'owner', displayName: '房主', email: 'owner@example.com', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, role: 'user', recordsVisibility: 'private', tutorialSeen: true, createdAt: 0 };
  await services.aiSettings.update(owner.id as AccountId, [{ id: 'main', presetId: preset.id, model: 'test', apiKey: 'test-key' }]);
  const calls: string[] = [];
  const release = createReleaseGate({ now: () => 0 });
  let finishFetch!: () => void;
  const responseReady = new Promise<void>(resolve => { finishFetch = resolve; });
  vi.stubGlobal('fetch', async (_url: string, input: { body: string }) => {
    const { messages } = JSON.parse(input.body) as { messages: { content: string }[] };
    const prompt = messages[1]!.content;
    calls.push(prompt);
    await responseReady;
    const answer = prompt.split('示例信封：\n')[1]!.split('\n')[0]!;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: answer } }] }) };
  });
  let now = 1_000;
  const runtime = createApplication(services, 'session', { releaseGames: release.games('ordinary'), manualClock: true, recordGame: false, now: () => now });
  dispose = async () => { finishFetch(); await runtime.dispose(); };
  const request = async (actor: AccountProfileDto, type: ClientRequest['type'], payload: unknown) => runtime.application.request(actor, clientRequestSchema.parse({
    version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload,
  }));
  const room = await request(owner, 'room.create', { title: 'AI 对局', roomKey: 'test-key' }) as RoomViewDto;
  const roomId = room.id;
  await request(owner, 'room.chooseStoryteller', { roomId, kind: 'ai' });
  await request(owner, 'room.sit', { roomId, seat: 1 });
  await request(owner, 'room.setScript', { roomId, script: standardScript(createOfficialRegistry()) });
  const players = [owner];
  for (let seat = 2; seat <= 5; seat++) {
    const player = { ...owner, id: `p${seat}`, username: `player${seat}`, displayName: `玩家${seat}` };
    players.push(player);
    await request(player, 'room.join', { roomId, roomKey: 'test-key' });
    await request(player, 'room.sit', { roomId, seat });
  }
  await expect(request(owner, 'room.getConfiguration', { roomId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(request(owner, 'game.start', { roomId, configuration: {} })).rejects.toBeDefined();
  await request(owner, 'game.start', { roomId });
  await vi.waitFor(async () => expect((await runtime.application.snapshot(owner, roomId)).game?.lifecycle).toBe('ready'));
  await expect(request(owner, 'game.command', { roomId, command: { type: 'enterDay' } })).rejects.toMatchObject({ code: 'forbidden' });
  runtime.tick(); now += 2_001; runtime.tick();
  await vi.waitFor(async () => expect(calls.length).toBeGreaterThan(0));
  const snapshot = snapshotSchema.parse(await runtime.application.snapshot(owner, roomId));
  expect(snapshot.room.storyteller).toEqual({ kind: 'ai' });
  expect(snapshot.room.members.find(member => member.accountId === owner.id)?.seat).toBe(1);
  expect(snapshot.configuration).toBeUndefined();
  expect(snapshot.game?.self?.seat).toBe(1);
  expect(snapshot.game?.players.every(player => player.role === undefined)).toBe(true);
  expect(snapshot.game?.decisions.every(decision => decision.ownerSeat === 1)).toBe(true);
  expect(calls.some(prompt => prompt.includes('【游戏上下文】'))).toBe(true);
  const shutdown = runtime.dispose();
  await new Promise(resolve => setTimeout(resolve, 1050));
  expect(release.status().active.ordinary).toBe(1);
  finishFetch();
  await shutdown;
  expect(release.status().active.ordinary).toBe(0);

});
