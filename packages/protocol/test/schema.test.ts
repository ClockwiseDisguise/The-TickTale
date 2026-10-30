import { describe, expect, it } from 'vitest';
import * as protocol from '../src/index.js';

const profile = {
  id: 'account-1', username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, createdAt: 1000,
};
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
    const captcha = { captchaId: 'captcha-1', captcha: 'aB23c' };
    const input = {
      username: ' Alice ', email: ' Alice@Gmail.com ', displayName: ' 爱丽丝 ', password: '  a long passphrase  ', ...captcha,
    };
    expect(protocol.registerRequestSchema.parse(input)).toEqual(input);
    expect(protocol.loginRequestSchema.parse({ username: 'alice', password: 'legacy', ...captcha }))
      .toEqual({ username: 'alice', password: 'legacy', ...captcha });
    expect(protocol.updateDisplayNameRequestSchema.parse({ displayName: '新昵称' })).toEqual({ displayName: '新昵称' });
    const avatar = 'data:image/webp;base64,UklGRiQAAABXRUJQ';
    expect(protocol.updateAvatarRequestSchema.parse({ avatar })).toEqual({ avatar });
    expect(protocol.accountProfileSchema.parse({ ...profile, avatar })).toEqual({ ...profile, avatar });
    const challenge = { id: 'captcha-1', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: 6000 };
    expect(protocol.captchaChallengeSchema.parse(challenge)).toEqual(challenge);
  });

  it('rejects forged identity fields and unbounded credentials', () => {
    const captcha = { captchaId: 'captcha-1', captcha: 'aB23c' };
    expect(protocol.registerRequestSchema.safeParse({
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'password', ...captcha, id: 'admin',
    }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ username: 'alice', displayName: '爱丽丝', password: 'password', ...captcha }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'password',
    }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({ username: 'alice', password: 'a'.repeat(257), ...captcha }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({ username: 'alice', password: 'legacy' }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({
      username: 'alice', password: 'legacy', captchaId: 'captcha-1', captcha: 'a'.repeat(17),
    }).success).toBe(false);
    expect(protocol.captchaChallengeSchema.safeParse({
      id: 'captcha-1', image: 'data:image/png;base64,AAAA', expiresAt: 6000,
    }).success).toBe(false);
    expect(protocol.updateDisplayNameRequestSchema.safeParse({ id: 'victim', displayName: '改名' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({ avatar: 'data:image/svg+xml;base64,AAAA' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({ avatar: 'data:image/png;base64,AAAA', id: 'victim' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({
      avatar: `data:image/png;base64,${'A'.repeat(protocol.AVATAR_DATA_URL_MAX_LENGTH)}`,
    }).success).toBe(false);
  });

  it('only accepts public profile fields and excludes bearer tokens from JSON login responses', () => {
    expect(protocol.accountProfileSchema.parse(profile)).toEqual(profile);
    const login = { profile, expiresAt: 6000 };
    expect(protocol.loginResponseSchema.parse(login)).toEqual(login);
    for (const extra of [{ passwordHash: 'secret' }, { password: 'secret' }, { status: 'disabled' }]) {
      expect(protocol.accountProfileSchema.safeParse({ ...profile, ...extra }).success).toBe(false);
    }
    expect(protocol.accountProfileSchema.safeParse({ ...profile, avatar: 'data:image/svg+xml;base64,AAAA' }).success).toBe(false);
    expect(protocol.loginResponseSchema.safeParse({ ...login, token: 'secret' }).success).toBe(false);
  });
});

describe('lobby contracts', () => {
  it('accepts public room snapshots without hidden state', () => {
    expect(protocol.roomViewSchema.parse(room)).toEqual(room);
    expect(protocol.roomViewSchema.safeParse({ ...room, bannedAccountIds: ['account-3'] }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], role: 'demon' }] }).success).toBe(false);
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
    expect(protocol.roomViewSchema.safeParse({ ...room, ...change }).success).toBe(false);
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
      const request = { kind: 'request', version: 1, requestId: 'req-1', type, payload };
      expect(protocol.clientMessageSchema.safeParse(request).success, String(type)).toBe(true);
      expect(protocol.clientMessageSchema.safeParse({ ...request, actorId: 'admin' }).success).toBe(false);
    }
  });

  it.each([
    ['room.sit', { roomId: 'room-1', seat: 0 }],
    ['room.sit', { roomId: 'room-1', seat: 1.5 }],
    ['room.create', { title: '', seatCount: 21 }],
    ['room.list', { offset: -1, limit: 1000 }],
    ['room.join', { roomId: 'room-1', accountId: 'victim' }],
  ])('rejects invalid request payloads: %s', (type, payload) => {
    expect(protocol.clientMessageSchema.safeParse({ kind: 'request', version: 1, requestId: 'req-1', type, payload }).success).toBe(false);
  });
});

describe('message envelopes', () => {
  it('accepts correlated responses, room events and acknowledgements', () => {
    expect(protocol.serverMessageSchema.parse({ kind: 'response', version: 1, requestId: 'req-1', ok: true, result: room })).toMatchObject({ ok: true });
    expect(protocol.serverMessageSchema.parse({ kind: 'response', version: 1, requestId: 'req-1', ok: false, error: { code: 'forbidden', message: 'not allowed' } })).toMatchObject({ ok: false });
    expect(protocol.serverMessageSchema.parse({ kind: 'event', version: 1, roomId: room.id, sequence: 1, type: 'room.updated', payload: room })).toMatchObject({ sequence: 1 });
    expect(protocol.clientMessageSchema.parse({ kind: 'ack', version: 1, roomId: room.id, sequence: 1 })).toMatchObject({ kind: 'ack' });
  });

  it('rejects unsupported versions, mismatched event rooms and exception details', () => {
    expect(protocol.clientMessageSchema.safeParse({ kind: 'ack', version: 2, roomId: room.id, sequence: 1 }).success).toBe(false);
    expect(protocol.serverMessageSchema.safeParse({ kind: 'event', version: 1, roomId: 'other', sequence: 1, type: 'room.updated', payload: room }).success).toBe(false);
    expect(protocol.apiErrorSchema.safeParse({ code: 'internal-error', message: 'failed', stack: 'secret' }).success).toBe(false);
    expect(protocol.apiErrorSchema.safeParse({ code: 'random-error', message: 'failed' }).success).toBe(false);
  });
});
