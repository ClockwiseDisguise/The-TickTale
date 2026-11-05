import { describe, expect, it } from 'vitest';
import * as protocol from '../src/index.js';

it('rejects version 1 envelopes before sending the new strict storyteller control snapshot', () => {
  expect(protocol.liveClientMessageSchema.safeParse({ version: 1, kind: 'request', requestId: 'old-client', type: 'session.get', payload: { roomId: 'room' } }).success).toBe(false);
});

const profile = { id: 'account-1', username: 'alice', email: 'alice@qq.com', displayName: '爱丽丝', avatar: null, createdAt: 1000 };
const room = {
  id: 'room-1', title: '今晚的钟楼', status: 'lobby', hostId: 'account-1', storytellerId: 'account-1',
  seatCount: 2, memberLimit: 4, spectatorVisibility: 'public', version: 0, createdAt: 1000, updatedAt: 1000,
  members: [
    { accountId: 'account-1', displayName: '爱丽丝', seat: null, joinedAt: 1000 },
    { accountId: 'account-2', displayName: '鲍勃', seat: 1, joinedAt: 1000 },
  ],
};

describe('account contracts', () => {
  it('accepts bounded raw input while leaving business normalization to accounts', () => {
    const input = { username: ' Alice ', email: 'alice@qq.com', displayName: ' 爱丽丝 ', password: '  a long passphrase  ' };
    expect(protocol.liveRegisterRequestSchema.parse(input)).toEqual(input);
    expect(protocol.liveLoginRequestSchema.parse({ username: 'alice', password: 'legacy' })).toEqual({ username: 'alice', password: 'legacy' });
    expect(protocol.updateDisplayNameRequestSchema.parse({ displayName: '新昵称' })).toEqual({ displayName: '新昵称' });
    expect(protocol.liveUpdateDisplayNameRequestSchema.parse({ displayName: '新昵称' })).toEqual({ displayName: '新昵称' });
    expect(protocol.liveUpdateAvatarRequestSchema.parse({ avatar: 'data:image/png;base64,iVBORw0KGgo=' })).toEqual({ avatar: 'data:image/png;base64,iVBORw0KGgo=' });
  });

  it('rejects forged identity fields and unbounded credentials', () => {
    expect(protocol.liveRegisterRequestSchema.safeParse({ username: 'alice', displayName: '爱丽丝', password: 'password', id: 'admin' }).success).toBe(false);
    expect(protocol.liveLoginRequestSchema.safeParse({ username: 'alice', password: 'a'.repeat(257) }).success).toBe(false);
    expect(protocol.updateDisplayNameRequestSchema.safeParse({ id: 'victim', displayName: '改名' }).success).toBe(false);
    expect(protocol.liveUpdateAvatarRequestSchema.safeParse({ avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }).success).toBe(false);
    expect(protocol.liveUpdateAvatarRequestSchema.safeParse({ avatar: 'not-a-data-url' }).success).toBe(false);
  });

  it('only accepts public profile fields and excludes bearer tokens from JSON login responses', () => {
    expect(protocol.liveAccountProfileSchema.parse(profile)).toEqual(profile);
    const login = { profile, expiresAt: 6000 };
    expect(protocol.liveLoginResponseSchema.parse(login)).toEqual(login);
    for (const extra of [{ passwordHash: 'secret' }, { password: 'secret' }, { status: 'disabled' }]) {
      expect(protocol.liveAccountProfileSchema.safeParse({ ...profile, ...extra }).success).toBe(false);
    }
    expect(protocol.liveLoginResponseSchema.safeParse({ ...login, token: 'secret' }).success).toBe(false);
  });
});

describe('lobby contracts', () => {
  it('accepts public room snapshots without hidden state', () => {
    expect(protocol.liveRoomViewSchema.parse(room)).toEqual(room);
    expect(protocol.liveRoomViewSchema.safeParse({ ...room, bannedAccountIds: ['account-3'] }).success).toBe(false);
    expect(protocol.liveRoomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], role: 'demon' }] }).success).toBe(false);
  });

  it.each([
    { members: [room.members[0], room.members[0]] },
    { members: [room.members[0], room.members[1], { accountId: 'account-3', displayName: '查理', seat: 1, joinedAt: 1000 }] },
    { storytellerId: 'missing' },
    { storytellerId: 'account-2' },
    { members: [room.members[0], { ...room.members[1], seat: 3 }] },
    { updatedAt: 999 },
    { memberLimit: 1 },
  ])('rejects an inconsistent lobby snapshot: %j', (change) => {
    expect(protocol.liveRoomViewSchema.safeParse({ ...room, ...change }).success).toBe(false);
  });

  it('accepts each bounded lobby request and disallows a client-supplied actor', () => {
    const requests = [
      ['room.create', { title: '今晚的钟楼' }],
      ['room.list', { offset: 0, limit: 20 }],
      ...['get', 'join', 'leave', 'stand', 'close'].map((action) => [`room.${action}`, { roomId: 'room-1' }]),
      ['room.sit', { roomId: 'room-1', seat: 1 }],
      ['room.assignSeat', { roomId: 'room-1', targetId: 'account-2', seat: 1 }],
      ...['removeFromSeat', 'transferHost', 'transferStoryteller', 'kick', 'ban', 'unban'].map((action) => [
        `room.${action}`, { roomId: 'room-1', targetId: 'account-2' },
      ]),
      ['room.setVisibility', { roomId: 'room-1', visibility: 'storyteller' }],
    ];
    for (const [type, payload] of requests) {
      const request = { kind: 'request', version: protocol.PROTOCOL_VERSION, requestId: 'req-1', type, payload };
      expect(protocol.liveClientMessageSchema.safeParse(request).success, String(type)).toBe(true);
      expect(protocol.liveClientMessageSchema.safeParse({ ...request, actorId: 'admin' }).success).toBe(false);
    }
  });

  it.each([
    ['room.sit', { roomId: 'room-1', seat: 0 }],
    ['room.sit', { roomId: 'room-1', seat: 1.5 }],
    ['room.create', { title: '', seatCount: 21 }],
    ['room.list', { offset: -1, limit: 1000 }],
    ['room.join', { roomId: 'room-1', accountId: 'victim' }],
  ])('rejects invalid request payloads: %s', (type, payload) => {
    expect(protocol.liveClientMessageSchema.safeParse({ kind: 'request', version: protocol.PROTOCOL_VERSION, requestId: 'req-1', type, payload }).success).toBe(false);
  });
});

describe('message envelopes', () => {
  it('accepts correlated responses, room events and acknowledgements', () => {
    expect(protocol.liveServerMessageSchema.parse({ kind: 'response', version: protocol.PROTOCOL_VERSION, requestId: 'req-1', ok: true, result: room })).toMatchObject({ ok: true });
    expect(protocol.liveServerMessageSchema.parse({ kind: 'response', version: protocol.PROTOCOL_VERSION, requestId: 'req-1', ok: false, error: { code: 'forbidden', message: 'not allowed' } })).toMatchObject({ ok: false });
    expect(protocol.liveServerMessageSchema.parse({ kind: 'event', version: protocol.PROTOCOL_VERSION, roomId: room.id, sequence: 1, type: 'room.updated', payload: room })).toMatchObject({ sequence: 1 });
    expect(protocol.liveClientMessageSchema.parse({ kind: 'ack', version: protocol.PROTOCOL_VERSION, roomId: room.id, sequence: 1 })).toMatchObject({ kind: 'ack' });
  });

  it('rejects unsupported versions, mismatched event rooms and exception details', () => {
    expect(protocol.liveClientMessageSchema.safeParse({ kind: 'ack', version: 999, roomId: room.id, sequence: 1 }).success).toBe(false);
    expect(protocol.liveServerMessageSchema.safeParse({ kind: 'event', version: protocol.PROTOCOL_VERSION, roomId: 'other', sequence: 1, type: 'room.updated', payload: room }).success).toBe(false);
    expect(protocol.liveApiErrorSchema.safeParse({ code: 'internal-error', message: 'failed', stack: 'secret' }).success).toBe(false);
    expect(protocol.liveApiErrorSchema.safeParse({ code: 'random-error', message: 'failed' }).success).toBe(false);
  });
});

describe('prototype adapter isolation', () => {
  it('keeps production game commands and prototype controls in separate envelopes', () => {
    const request = { version: protocol.PROTOCOL_VERSION, kind: 'request', requestId: 'req-1', type: 'game.command' };
    const prototype = { ...request, payload: { roomId: '123456', command: { type: 'startVote' } } };
    const production = { ...request, payload: { roomId: '123456', command: { type: 'endDay' } } };
    expect(protocol.liveClientRequestSchema.safeParse(prototype).success).toBe(true);
    expect(protocol.clientRequestSchema.safeParse(prototype).success).toBe(false);
    expect(protocol.clientRequestSchema.safeParse(production).success).toBe(true);
    expect(protocol.liveClientRequestSchema.safeParse(production).success).toBe(false);
  });

  it('preserves production captcha, room key, and playing-state requirements', () => {
    const login = { username: 'alice', password: 'legacy' };
    expect(protocol.liveLoginRequestSchema.safeParse(login).success).toBe(true);
    expect(protocol.loginRequestSchema.safeParse(login).success).toBe(false);
    expect(protocol.liveCreateRoomRequestSchema.safeParse({ title: 'Demo' }).success).toBe(true);
    expect(protocol.createRoomRequestSchema.safeParse({ title: 'Demo' }).success).toBe(false);
    const playing = { ...room, id: '123456', status: 'playing' };
    const inGame = { ...playing, status: 'in-game' };
    expect(protocol.roomViewSchema.safeParse(playing).success).toBe(true);
    expect(protocol.liveRoomViewSchema.safeParse(playing).success).toBe(false);
    expect(protocol.liveRoomViewSchema.safeParse(inGame).success).toBe(true);
    expect(protocol.roomViewSchema.safeParse(inGame).success).toBe(false);
  });

  it('requires signup email and exposes safe public account failures in the adapter', () => {
    const signup = { username: 'alice', displayName: 'Alice', password: 'A long passphrase 2026' };
    expect(protocol.liveRegisterRequestSchema.safeParse(signup).success).toBe(false);
    expect(protocol.liveRegisterRequestSchema.safeParse({ ...signup, email: 'alice@qq.com' }).success).toBe(true);
    for (const code of ['invalid-email', 'email-taken', 'invalid-avatar', 'game-busy']) {
      expect(protocol.liveApiErrorSchema.safeParse({ code, message: 'Request failed' }).success).toBe(true);
    }
  });
});

describe('live game projection', () => {
  it('accepts settled signed nomination votes from the live session', () => {
    const game = {
      id: 'game-1', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1,
      players: [], log: [], decisions: [], voting: null,
      nominations: [{ nominator: 1, nominee: 2, votes: -1, result: 'rejected' }],
      pendingExecution: null, executionResolved: false, verdict: null,
    };
    expect(protocol.liveGameSchema.parse(game)).toEqual(game);
  });
});
