import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { expect, it } from 'vitest';
import { createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository, createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore } from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, type AccountProfileDto, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../../src/application/create-application.js';
import { createAccountServices } from '../../src/application/accounts/services.js';

it('creates five empty seats without choosing a script or allowing distribution', async () => {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000, aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository() });
  const runtime = createApplication(services, 'session');
  const host: AccountProfileDto = { id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 1, recordsVisibility: 'public', tutorialSeen: true, role: 'user' };
  try {
    const room = await runtime.application.request(host, { version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'room.create', payload: { title: 'New room', roomKey: 'Night-26' } }) as RoomViewDto;
    const snapshot = await runtime.application.snapshot(host, room.id);
    expect(snapshot.room.seatCount).toBe(5);
    expect(snapshot.setup.script).toBeNull();
    expect(snapshot.setup.deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
    expect(snapshot.setup.readiness).toMatchObject({ scriptSelected: false, canStart: false });
    expect(snapshot.room.storyteller).toEqual({ kind: 'human', accountId: host.id });
    expect(snapshot.configuration?.deliveryDelay).toEqual({ minSeconds: 0, maxSeconds: 0 });
    const request = (type: string, payload: unknown, actor = host) => runtime.application.request(actor,
      clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload }));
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
