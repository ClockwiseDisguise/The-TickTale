import { expect, it } from 'vitest';
import { createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository, createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore } from '@ticktale/persistence';
import { PROTOCOL_VERSION, type AccountProfileDto, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../src/application/create-application.js';
import { createAccountServices } from '../src/composition/services.js';

it('creates five empty seats without choosing a script or allowing distribution', async () => {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000, aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository() });
  const runtime = createApplication(services, 'session');
  const host: AccountProfileDto = { id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid', avatar: null, createdAt: 1, recordsVisibility: 'public', role: 'user' };
  try {
    const room = await runtime.application.request(host, { version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'room.create', payload: { title: 'New room', roomKey: 'Night-26' } }) as RoomViewDto;
    const snapshot = await runtime.application.snapshot(host, room.id);
    expect(snapshot.room.seatCount).toBe(5);
    expect(snapshot.setup.script).toBeNull();
    expect(snapshot.setup.readiness).toMatchObject({ scriptSelected: false, canStart: false });
    expect(snapshot.room.storyteller).toEqual({ kind: 'pending' });
    expect(snapshot.configuration).toBeUndefined();
    await expect(runtime.application.request(host, { version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'game.start', payload: { roomId: room.id } })).rejects.toBeTruthy();
  } finally { runtime.dispose(); }
});
