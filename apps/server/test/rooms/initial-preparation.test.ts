import { createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { expect, it } from 'vitest';
import { createInMemoryAdmissionPluginStateRepository, createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository, createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryCustomScriptRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore } from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, type AccountProfileDto, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../../src/application/create-application.js';
import { createAccountServices } from '../../src/application/accounts/services.js';

function testApplication(options?: Parameters<typeof createApplication>[2]) {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository() });
  const runtime = createApplication(services, 'session', options);
  const host: AccountProfileDto = { id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 1, recordsVisibility: 'public', tutorialSeen: true, role: 'user' };
  const request = (type: string, payload: unknown, actor = host) => runtime.application.request(actor,
    clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload }));
  return { runtime, host, request };
}

it('creates five empty seats without choosing a script or allowing distribution', async () => {
  const { runtime, host, request } = testApplication();
  try {
    const room = await request('room.create', { title: 'New room', roomKey: 'Night-26' }) as RoomViewDto;
    const snapshot = await runtime.application.snapshot(host, room.id);
    expect(snapshot.room.seatCount).toBe(5);
    expect(snapshot.setup.script).toBeNull();
    expect(snapshot.setup.deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
    expect(snapshot.setup.readiness).toMatchObject({ scriptSelected: false, canStart: false });
    expect(snapshot.room.storyteller).toEqual({ kind: 'human', accountId: host.id });
    expect(snapshot.configuration?.deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
    await request('room.setDeliveryDelay', { roomId: room.id, minSeconds: 10, maxSeconds: 30 });
    const saved = await runtime.application.snapshot(host, room.id);
    expect(saved.setup.deliveryDelay).toEqual({ minSeconds: 10, maxSeconds: 30 });
    expect(saved.configuration?.deliveryDelay).toEqual({ minSeconds: 10, maxSeconds: 30 });
    await expect(request('room.setDeliveryDelay', { roomId: room.id, minSeconds: 0, maxSeconds: 0 },
      { ...host, id: 'outsider' })).rejects.toMatchObject({ code: 'not-member' });
    await request('room.setDeliveryDelay', { roomId: room.id, minSeconds: 0, maxSeconds: 0 });
    expect((await runtime.application.snapshot(host, room.id)).setup.deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
    await expect(runtime.application.request(host, { version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'game.start', payload: { roomId: room.id } })).rejects.toBeTruthy();
  } finally { runtime.dispose(); }
});

it('publishes host speech settings in lobby snapshots after a successful request', async () => {
  const { runtime, host, request } = testApplication();
  const guest = { ...host, id: 'guest', displayName: 'Guest' };
  const updatedRoomIds: string[] = [];
  let unsubscribe = () => {};
  try {
    const room = await request('room.create', { title: 'Speech settings', roomKey: 'Night-26' }) as RoomViewDto;
    const joined = await request('room.join', { roomId: room.id, roomKey: 'Night-26' }, guest) as RoomViewDto;
    unsubscribe = runtime.application.subscribe(id => { updatedRoomIds.push(id); });

    const aiSpeech = { preset: 'relaxed', publicGap: { minSeconds: 3.5, maxSeconds: 9 }, ambientGap: { minSeconds: 10, maxSeconds: 20 } };
    await expect(request('room.setAiSpeech', { roomId: room.id, ...aiSpeech }, guest)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await runtime.application.snapshot(guest, room.id)).setup.aiSpeech).toEqual({ preset: 'balanced' });
    await expect(request('room.setAiSpeech', { roomId: room.id, ...aiSpeech })).resolves.toMatchObject({ id: room.id, version: joined.version + 1 });
    expect(updatedRoomIds).toEqual([room.id]);
    await expect(request('room.getSetup', { roomId: room.id }, guest)).resolves.toMatchObject({ aiSpeech });
    await expect(request('room.getConfiguration', { roomId: room.id })).resolves.toMatchObject({ aiSpeech });
    expect(await runtime.application.snapshot(guest, room.id)).toMatchObject({ setup: { aiSpeech } });
    expect(await runtime.application.snapshot(host, room.id)).toMatchObject({ setup: { aiSpeech }, configuration: { aiSpeech } });
  } finally { unsubscribe(); runtime.dispose(); }
});

it.each([0, 1])('deals the official Balloonist through the room protocol with adjustment %i', async adjustment => {
  const { runtime, host, request } = testApplication();
  try {
    const room = await request('room.create', { title: 'Balloonist', roomKey: 'Night-26' }) as RoomViewDto;
    const players = Array.from({ length: 5 }, (_, i) => ({ ...host, id: `p${i + 1}`, displayName: `Player ${i + 1}` }));
    for (const [i, player] of players.entries()) {
      await request('room.join', { roomId: room.id, roomKey: 'Night-26' }, player);
      await request('room.sit', { roomId: room.id, seat: i + 1 }, player);
    }
    const snapshot = await runtime.application.snapshot(host, room.id);
    const roles = ['balloonist', 'soldier', adjustment === 0 ? 'mayor' : 'butler', 'poisoner', 'imp'];
    const configuration = {
      seatCount: 5, times: snapshot.setup.times,
      script: { id: 'setup-fixture', name: '设置测试', roles, minPlayers: 5, maxPlayers: 15 },
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role, ...(i === 0 ? { outsiderAdjustment: adjustment } : {}) })),
    };
    await request('game.start', { roomId: room.id, configuration });
    await expect.poll(async () => (await runtime.application.snapshot(players[0]!, room.id)).game?.self?.role).toBe('balloonist');
    const publicSnapshot = await runtime.application.snapshot(players[1]!, room.id);
    expect(publicSnapshot.configuration).toBeUndefined();
    expect(publicSnapshot.game?.players[0]?.role).toBeUndefined();
  } finally { runtime.dispose(); }
});

it('forwards a numeric-only vote and a legacy hand through authenticated application requests', async () => {
  const registry = createTestRegistry();
  const policy = {maxVotesPerNomination: 2};
  registry.register({id: 'poisoner', team: 'minion', hooks: {passive: {dayPolicy: () => policy}}, dayAbilities: {publicPolicy: () => policy}});
  const {runtime, host, request} = testApplication({registry, manualProgression: true, manualClock: true});
  try {
    const {id: roomId} = await request('room.create', {title: 'Wire votes', roomKey: 'Night-26'}) as RoomViewDto;
    const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
    const players = roles.map((_, index) => ({...host, id: 'p' + index, displayName: 'Player ' + index}));
    for (const [index, player] of players.entries()) {
      await request('room.join', {roomId, roomKey: 'Night-26'}, player);
      await request('room.sit', {roomId, seat: index + 1}, player);
    }
    const view = async (actor = host) => (await runtime.application.snapshot(actor, roomId)).game;
    await request('game.start', {roomId, configuration: {seatCount: 5,
      script: {id: 'test', name: 'Test', roles, minPlayers: 5, maxPlayers: 5},
      times: {night: 15, chat: 60, nomination: 10, debate: 15, vote: 5}, rolePresets: roles.map((role, i) => ({role, seat: i + 1}))}});
    const command = (type: string, actor = host, extra = {}) => request('game.command', {roomId, command: {type, ...extra}}, actor);
    await expect.poll(async () => (await view())?.lifecycle).toBe('ready');
    await command('enterNight');
    await expect.poll(async () => (await view())?.busy).toBe(false);
    await command('enterDay');
    await expect.poll(async () => (await view())?.dayStage).toBe('chat');
    await command('nominations');
    await expect.poll(async () => (await view())?.dayStage).toBe('nominations');
    await command('nominate', players[0], {nominee: 2});
    await expect.poll(async () => (await view())?.decisions[0]?.id).toBeTruthy();
    await request('decision.answer', {roomId, decisionId: (await view())!.decisions[0]!.id, answer: {confirmed: true}});
    await expect.poll(async () => (await view())?.dayStage).toBe('debate');
    await command('startVote');
    await expect.poll(async () => (await view())?.voting?.id).toBeTruthy();
    const {id: voteId, order} = (await view())!.voting!;
    await request('vote.set', {roomId, voteId, votes: 2}, players[0]);
    await request('vote.set', {roomId, voteId, raised: true, useDeadVote: false}, players[1]);
    await expect(request('vote.set', {roomId, voteId, votes: 3}, players[0])).rejects.toThrow();
    for (let i = 0; i < order.length; i++) await request('vote.advance', {roomId, voteId});
    await expect.poll(async () => (await view(players[0]))?.nominations[0]?.votes).toBe(3);
  } finally { runtime.dispose(); }
});
