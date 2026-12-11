import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { afterEach, expect, it, vi } from 'vitest';
import { createCredentialCipher } from '@ticktale/accounts';
import type { AccountId, GameId, RandomSource } from '@ticktale/core';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, type AccountProfileDto, type ClientRequest } from '@ticktale/protocol';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createApplication } from '../../src/application/create-application.js';
import { createReleaseGate } from '../../src/infrastructure/release-gate.js';
import { createSinglePlayerService } from '../../src/application/simulator/single-player.js';

const owner: AccountProfileDto = { id: 'owner', username: 'owner', displayName: '用户', email: 'owner@example.com', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 0, recordsVisibility: 'private', tutorialSeen: true, role: 'user' };
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { await Promise.all(cleanup.splice(0).map(dispose => dispose())); vi.unstubAllGlobals(); });
const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => [...items] };
async function fixture(configured = true, wallNow?: () => number) {
  const services = createAccountServices(
    createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    { sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository(), aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 7)) },
  );
  if (configured) {
    const preset = await services.aiPresets.create({ name: '测试模型', baseUrl: 'https://model.example.com/chat/completions' });
    await services.aiSettings.update(owner.id as AccountId, [{ id: 'main', presetId: preset.id, model: 'test', apiKey: 'test-key' }]);
  }
  const release = createReleaseGate({ now: () => 0 });
  const service = createSinglePlayerService({ now: wallNow, createRuntime: (now, progression) => createApplication(services, 'session', { ...progression, releaseGames: release.games('simulator'), now, random, manualClock: true, recordGame: false }) });
  cleanup.push(() => service.dispose());
  return { service, services, release };
}
function command(type: ClientRequest['type'], payload: unknown) {
  return clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload });
}

it('resumes and restarts each mode independently, binding the real owner independently in both rooms', async () => {
  const { service } = await fixture();
  const manual = (await service.create(owner)).state!;
  const ai = (await service.create(owner, { mode: 'ai-storyteller' })).state!;
  expect(ai.id).not.toBe(manual.id);
  expect(ai.mode).toBe('ai-storyteller');
  expect(ai.snapshot.room.storyteller).toEqual({ kind: 'ai' });
  expect(ai.actors.filter(actor => actor.seat !== null)).toHaveLength(5);
  expect(ai.actors.every(actor => !actor.storyteller)).toBe(true);
  expect(ai.snapshot.configuration).toBeUndefined();
  expect((await service.mine(owner)).state?.id).toBe(manual.id);
  expect((await service.mine(owner, 'ai-storyteller')).state?.id).toBe(ai.id);
  const restarted = (await service.operate(owner, ai.id, { type: 'restart' })).state!;
  expect(restarted.mode).toBe('ai-storyteller');
  expect(restarted.id).not.toBe(ai.id);
  expect((await service.mine(owner)).state?.id).toBe(manual.id);
  await expect(service.operate(owner, ai.id, { type: 'snapshot' })).rejects.toMatchObject({ status: 404 });
  await expect(service.operate(owner, restarted.id, { type: 'request', actorId: restarted.hostId,
    request: command('room.chooseStoryteller', { roomId: restarted.snapshot.room.id, kind: 'human' }) })).rejects.toMatchObject({ code: 'forbidden' });
});

it('rejects AI mode without a configured model and preserves the manual simulation', async () => {
  const { service } = await fixture(false);
  const manual = (await service.create(owner)).state!;
  await expect(service.create(owner, { mode: 'ai-storyteller' })).rejects.toMatchObject({ code: 'ai-model-unavailable' });
  expect((await service.mine(owner, 'ai-storyteller')).state).toBeNull();
  expect((await service.mine(owner)).state?.id).toBe(manual.id);
});

it('awaits an old simulator storyteller HTTP receipt across a restart', async () => {
  let wallNow = 1_000_000;
  const { service, services, release } = await fixture(true, () => wallNow);
  let finish!: () => void;
  const response = new Promise<void>(resolve => { finish = resolve; });
  const fetch = vi.fn(async () => { await response; return { ok: false, status: 500 }; });
  vi.stubGlobal('fetch', fetch);
  try {
    let sim = (await service.create(owner, { mode: 'ai-storyteller' })).state!;
    await service.operate(owner, sim.id, { type: 'advance', seconds: 10 });
    const run = (type: ClientRequest['type'], payload: Record<string, unknown> = {}) => service.operate(owner, sim.id, {
      type: 'request', actorId: sim.hostId, request: command(type, { roomId: sim.snapshot.room.id, ...payload }),
    });
    await run('room.setScript', { script: { id: 'test', name: '测试',
      roles: ['soldier', 'mayor', 'slayer', 'chef', 'empath', 'washerwoman', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 15 } });
    sim = (await run('game.start')).state!;
    const archiveId = sim.snapshot.game!.id as GameId;
    const viewer = { kind: 'participant', accountId: owner.id as AccountId } as const;
    expect(await services.gameArchive.detail(viewer, archiveId)).toMatchObject({
      source: 'simulation', status: 'running', participants: expect.arrayContaining([{ actorId: owner.id, accountId: owner.id,
        kind: 'controller', actorType: 'human', seat: null, displayName: owner.displayName, role: null, alignment: null, alive: null, won: null }]),
    });
    const players = (await services.gameArchive.detail(viewer, archiveId))!.participants.filter(actor => actor.kind === 'player');
    expect(players).toHaveLength(5);
    expect(players.every(actor => actor.actorType === 'simulated' && actor.accountId === null)).toBe(true);
    expect((await services.gameArchive.events(viewer, archiveId, { limit: 200 }))!.items.every(row =>
      row.payload.kind !== 'journal' || row.payload.entry.audience.kind === 'public')).toBe(true);
    const next = sim.tasks.find(task => task.action === 'progress')!;
    wallNow += 10;
    await service.operate(owner, sim.id, { type: 'progress', taskId: next.id });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    wallNow += 20;
    let replaced = false;
    const restart = service.operate(owner, sim.id, { type: 'restart' }).then(result => { replaced = true; return result; });
    await new Promise(resolve => setTimeout(resolve, 1050));
    expect(replaced).toBe(false);
    const old = await services.llmRequests.list({ gameId: archiveId, limit: 100 });
    expect(release.status().active.simulator).toBe(1);
    finish();
    expect((await restart).state!.id).not.toBe(sim.id);
    expect(old.items).toContainEqual(expect.objectContaining({ status: 'cancelled', parseStatus: 'skipped', executionStatus: 'unknown', startedAt: 1_000_010, completedAt: 1_000_030 }));
    expect(await services.gameArchive.detail(viewer, archiveId)).toMatchObject({ status: 'interrupted', revealed: false, startedAt: 1_000_000, endedAt: 1_000_030 });
    expect(release.status().active.simulator).toBe(0);
  } finally { finish(); }
});

it('lets the saved model host while collecting player actions without exposing storyteller truth', async () => {
  const { service, services } = await fixture();
  let modelCalls = 0;
  vi.stubGlobal('fetch', async (_url: string, input: { body: string }) => {
    modelCalls++;
    const prompt = JSON.parse(input.body).messages[1].content as string;
    const answer = prompt.split('示例信封：\n')[1]!.split('\n')[0]!;
    return Response.json({ choices: [{ message: { content: modelCalls === 1 ? 'invalid envelope' : answer } }] });
  });
  let sim = (await service.create(owner, { mode: 'ai-storyteller' })).state!;
  const run = (actorId: string, type: ClientRequest['type'], payload: Record<string, unknown> = {}) => service.operate(owner, sim.id, {
    type: 'request', actorId, request: command(type, { roomId: sim.snapshot.room.id, ...payload }),
  });
  await run(sim.hostId, 'room.setScript', { script: { id: 'test', name: '测试', roles: ['soldier', 'mayor', 'slayer', 'chef', 'empath', 'washerwoman', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 15 } });
  sim = (await run(sim.hostId, 'game.start')).state!;
  sim = (await service.operate(owner, sim.id, { type: 'advance', seconds: 30 })).state!;
  expect(sim.snapshot.game?.lifecycle).toBe('ready');
  const firstNight = sim.tasks.find(task => task.action === 'progress')!;
  sim = (await service.operate(owner, sim.id, { type: 'progress', taskId: firstNight.id })).state!;
  await vi.waitFor(async () => {
    sim = (await service.mine(owner, 'ai-storyteller')).state!;
    expect(sim.tasks.some(task => task.actorId !== sim.hostId)).toBe(true);
  });
  expect(modelCalls).toBeGreaterThan(0);
  await vi.waitFor(async () => {
    const page = await services.llmRequests.list({ gameId: sim.snapshot.game!.id as GameId, actorKind: 'storyteller', limit: 100 });
    const done = page.items.find(item => item.kind === 'repair' && item.executionStatus === 'accepted');
    const first = page.items.find(item => item.kind === 'initial' && item.requestId === done?.requestId);
    expect(first).toMatchObject({ parseStatus: 'failed', executionStatus: 'unknown' });
    expect(first!.attemptId).not.toBe(done!.attemptId);
    expect(done).toMatchObject({ parseStatus: 'succeeded', actorId: 'storyteller', seat: null });
    const detail = await services.llmRequests.detail(done!.attemptId);
    expect(detail?.executionResult).toEqual({ status: 'accepted', decisionId: done!.requestId });
    expect(JSON.parse(detail!.responseBody!)).toHaveProperty('choices');
  });
  expect(sim.tasks.every(task => task.actorId !== sim.hostId)).toBe(true);
  expect(sim.snapshot.game?.players.every(player => player.role === undefined)).toBe(true);
  const task = sim.tasks.find(task => task.panel === 'role')!;
  const playerView = (await service.operate(owner, sim.id, { type: 'snapshot', actorId: task.actorId })).state!;
  expect(playerView.snapshot.game?.decisions.some(decision => decision.id === task.id && decision.canAnswer)).toBe(true);
  expect(playerView.snapshot.configuration).toBeUndefined();
  await expect(run(sim.hostId, 'room.getConfiguration')).rejects.toMatchObject({ code: 'forbidden' });
  const action = playerView.snapshot.game!.decisions.find(decision => decision.id === task.id)!;
  expect(action.type).toBe('choosePlayer');
  await run(task.actorId, 'decision.answer', { decisionId: action.id, answer: [action.candidates[0]] });
  await vi.waitFor(async () => {
    sim = (await service.operate(owner, sim.id, { type: 'advance', seconds: 30 })).state!;
    expect(sim.tasks.find(task => task.action === 'progress')?.label).toContain('进入白天');
  });
  expect(sim.snapshot.game?.phase).toBe('night');
  sim = (await service.operate(owner, sim.id, { type: 'progress', taskId: sim.tasks.find(task => task.action === 'progress')!.id })).state!;
  expect(sim.snapshot.game?.phase).toBe('day');
  expect(sim.snapshot.game?.dayStage).toBe('chat');
  expect(sim.snapshot.game?.players.every(player => player.role === undefined)).toBe(true);
  await expect(run(sim.hostId, 'game.command', { command: { type: 'storytellerKill', target: 1 } })).rejects.toMatchObject({ code: 'forbidden' });
});
