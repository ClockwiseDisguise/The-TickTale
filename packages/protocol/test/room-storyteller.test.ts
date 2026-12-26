import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, clientRequestSchema, createRoomRequestSchema, roomViewSchema } from '../src/index.js';

const room = {
  id: '123456', title: 'AI 房间', status: 'lobby', hostId: 'host',
  storyteller: { kind: 'human', accountId: 'host' }, seatCount: 5, memberLimit: 32, spectatorVisibility: 'public',
  members: [{ accountId: 'host', displayName: '房主', seat: null, joinedAt: 0 }],
  version: 0, createdAt: 0, updatedAt: 0,
};

it('represents a human-hosted lobby and an AI room whose host is a seated player', () => {
  expect(roomViewSchema.safeParse(room).success).toBe(true);
  expect(roomViewSchema.safeParse({
    ...room, storyteller: { kind: 'ai' }, members: [{ ...room.members[0], seat: 1 }],
  }).success).toBe(true);
  expect(roomViewSchema.safeParse({ ...room, storyteller: { kind: 'human', accountId: 'missing' } }).success).toBe(false);
  const { storyteller: _storyteller, ...missingIdentity } = room;
  expect(roomViewSchema.safeParse(missingIdentity).success).toBe(false);
  expect(roomViewSchema.safeParse({ ...room, storytellerId: null }).success).toBe(false);
  expect(roomViewSchema.safeParse({ ...room, storyteller: { kind: 'pending' } }).success).toBe(false);
});

it('creates rooms without client-supplied storyteller identity or hosting defaults', () => {
  const input = { title: '新房间', roomKey: 'test-key' };
  expect(createRoomRequestSchema.safeParse(input).success).toBe(true);
  for (const patch of [{ storyteller: 'human' }, { storyteller: 'ai' }, { storytellerId: 'host' }]) {
    expect(createRoomRequestSchema.safeParse({ ...input, ...patch }).success).toBe(false);
  }
});

it('binds a room abort to one game without accepting a winner or host identity', () => {
  const abort = (payload: object) => clientRequestSchema.safeParse({
    version: PROTOCOL_VERSION, kind: 'request', type: 'room.abort', requestId: 'abort', payload,
  }).success;
  const target = { roomId: room.id, gameId: 'game-1' };
  expect(abort(target)).toBe(true);
  expect(abort({ roomId: room.id })).toBe(false);
  expect(abort({ ...target, winner: 'good' })).toBe(false);
  expect(abort({ ...target, actorId: 'host' })).toBe(false);
});

it('projects AI seats and rejects AI members that are unseated or own the room', () => {
  const ai = { accountId: 'ai_0123456789ab', displayName: 'AI 玩家 2号', seat: 2, joinedAt: 0, ai: true };
  const aiRoom = { ...room, members: [...room.members, ai] };
  expect(roomViewSchema.safeParse(aiRoom).success).toBe(true);
  expect(roomViewSchema.safeParse({ ...aiRoom, members: [...room.members, { ...ai, seat: null }] }).success).toBe(false);
  expect(roomViewSchema.safeParse({ ...aiRoom, hostId: ai.accountId }).success).toBe(false);
  expect(roomViewSchema.safeParse({ ...aiRoom, members: [...room.members, { ...ai, ai: false }] }).success).toBe(false);
});

it('keeps persona ids on AI seats and rejects them on human members', () => {
  const ai = { accountId: 'ai_0123456789ab', displayName: '冷面书记', seat: 2, joinedAt: 0, ai: true, personaId: 'cold-recorder' };
  expect(roomViewSchema.safeParse({ ...room, members: [...room.members, ai] }).success).toBe(true);
  expect(roomViewSchema.safeParse({
    ...room, members: [...room.members, { ...room.members[0], personaId: 'cold-recorder' }],
  }).success).toBe(false);
});

it('carries an independent numeric AI avatar and rejects it on human members or with invalid ids', () => {
  const ai = { accountId: 'ai_0123456789ab', displayName: '旧信使', seat: 2, joinedAt: 0, ai: true, personaId: 'old-letter', aiAvatarId: 3 };
  expect(roomViewSchema.safeParse({ ...room, members: [...room.members, ai] }).success).toBe(true);
  expect(roomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], aiAvatarId: 3 }] }).success).toBe(false);
  for (const aiAvatarId of [0, -1, 1.5, 'old-letter']) {
    expect(roomViewSchema.safeParse({ ...room, members: [...room.members, { ...ai, aiAvatarId }] }).success).toBe(false);
  }
});

it('accepts only a member id and a persona id when switching an AI persona', () => {
  const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'persona', type: 'room.setAiPersona' };
  expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: room.id, memberId: 'ai_bot', personaId: 'cold-recorder' } }).success).toBe(true);
  for (const payload of [
    { roomId: room.id, personaId: 'cold-recorder' },
    { roomId: room.id, memberId: 'ai_bot' },
    { roomId: room.id, memberId: 'ai_bot', personaId: 'cold-recorder', nickname: '改名' },
  ]) expect(clientRequestSchema.safeParse({ ...request, payload }).success).toBe(false);
});

it('accepts the AI seat commands with only a room id', () => {
  const request = (type: string, payload: unknown) => ({ version: PROTOCOL_VERSION, kind: 'request', requestId: 'req-ai', type, payload });
  for (const type of ['room.fillAiSeats', 'room.clearAiSeats']) {
    expect(clientRequestSchema.safeParse(request(type, { roomId: room.id })).success).toBe(true);
    expect(clientRequestSchema.safeParse(request(type, { roomId: room.id, channel: 'public' })).success).toBe(false);
    expect(clientRequestSchema.safeParse(request(type, {})).success).toBe(false);
  }
});

it('accepts a hosting selection without client-supplied system identity or credentials', () => {
  const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'select', type: 'room.chooseStoryteller', payload: { roomId: room.id, kind: 'ai' } };
  expect(clientRequestSchema.safeParse(request).success).toBe(true);
  expect(clientRequestSchema.safeParse({ ...request, payload: { ...request.payload, actor: 'ai' } }).success).toBe(false);
  expect(clientRequestSchema.safeParse({ ...request, payload: { ...request.payload, apiKey: 'secret' } }).success).toBe(false);
});

it('accepts only an explicit seat and room when adding one AI', () => {
  const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'one-ai', type: 'room.addAiAtSeat' };
  expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: room.id, seat: 3 } }).success).toBe(true);
  for (const payload of [{ roomId: room.id }, { roomId: room.id, seat: 0 }, { roomId: room.id, seat: 2, actorId: 'owner' }]) {
    expect(clientRequestSchema.safeParse({ ...request, payload }).success).toBe(false);
  }
});

it('accepts public typing or a directed signal with exactly one recipient and no draft', () => {
  const signal = (payload: object) => clientRequestSchema.safeParse({ version: PROTOCOL_VERSION, kind: 'request',
    type: 'chat.typing', requestId: 'typed', payload: {roomId: room.id, ...payload} }).success;
  expect(signal({})).toBe(true);
  expect(signal({channel: 'public'})).toBe(false);
  expect(signal({roomId: undefined})).toBe(false);
  expect(signal({channel: 'direct', peerAccountId: 'seat-b'})).toBe(true);
  expect(signal({channel: 'direct'})).toBe(false);
  expect(signal({channel: 'direct', peerAccountId: 'seat-b', draft:'secret'})).toBe(false);
});
