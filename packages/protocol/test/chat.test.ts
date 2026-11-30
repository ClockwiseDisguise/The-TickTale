import { describe, expect, it } from 'vitest';
import {
  CHAT_MESSAGE_MAX_CODE_POINTS, CHAT_PAGE_SIZE, PROTOCOL_VERSION,
  chatViewSchema, clientRequestSchema, removalEventSchema, serverMessageSchema,
} from '../src/index.js';

function envelope(type: string, payload: unknown) {
  return { version: PROTOCOL_VERSION, kind: 'request', requestId: 'req-chat', type, payload };
}

const alice = { accountId: 'alice', displayName: 'Alice' };
const bob = { accountId: 'bob', displayName: 'Bob' };

function entry(seq: number) {
  return { seq, at: 1000 + seq, sender: alice, body: `message ${seq}` };
}
function directEntry(seq: number) {
  return { ...entry(seq), recipient: bob };
}
function page(entries: readonly unknown[]) {
  return { channel: 'public', entries, head: entries.length, hasMore: false };
}

describe('chat request contracts', () => {
  it('routes evil-group messages and history without allowing a forged recipient', () => {
    expect(clientRequestSchema.safeParse(envelope('chat.send', { roomId: '123456', channel: 'evil', body: '群内计划' })).success).toBe(true);
    expect(clientRequestSchema.safeParse(envelope('chat.history', { roomId: '123456', channel: 'evil', afterOffset: 0 })).success).toBe(true);
    expect(clientRequestSchema.safeParse(envelope('chat.send', { roomId: '123456', channel: 'evil', peerAccountId: 'bob', body: '伪造收件人' })).success).toBe(false);
    const groupPage = { channel: 'evil', entries: [{ ...entry(1), group: 'evil' }], head: 1, hasMore: false };
    expect(chatViewSchema.parse(groupPage)).toEqual(groupPage);
    expect(chatViewSchema.safeParse({ ...groupPage, channel: 'public' }).success).toBe(false);
  });
  it('accepts public and direct send shapes without trusting extra fields', () => {
    const publicSend = { roomId: '123456', channel: 'public', body: 'hello' };
    const directSend = { roomId: '123456', channel: 'direct', peerAccountId: 'bob', body: 'hello' };
    expect(clientRequestSchema.parse(envelope('chat.send', publicSend))).toMatchObject({ payload: publicSend });
    expect(clientRequestSchema.parse(envelope('chat.send', directSend))).toMatchObject({ payload: directSend });
    expect(clientRequestSchema.safeParse(envelope('chat.send', { ...publicSend, sender: 'alice' })).success).toBe(false);
    expect(clientRequestSchema.safeParse(envelope('chat.send', { ...publicSend, peerAccountId: 'bob' })).success).toBe(false);
    expect(clientRequestSchema.safeParse(envelope('chat.send', { roomId: '123456', channel: 'direct', body: 'hi' })).success).toBe(false);
  });

  it('rejects chat text that escapes the visible single-line contract', () => {
    const send = (body: string) => clientRequestSchema.safeParse(
      envelope('chat.send', { roomId: '123456', channel: 'public', body }),
    ).success;
    expect(send('a'.repeat(CHAT_MESSAGE_MAX_CODE_POINTS))).toBe(true);
    expect(send('a'.repeat(CHAT_MESSAGE_MAX_CODE_POINTS + 1))).toBe(false);
    expect(send('')).toBe(false);
    expect(send('line one\nline two')).toBe(false);
    expect(send('\u0007bell')).toBe(false);
    expect(send(' leading')).toBe(false);
    expect(send('e\u0301')).toBe(false);
  });

  it('requires only the offset for history paging', () => {
    const history = (payload: unknown) => clientRequestSchema.safeParse(envelope('chat.history', payload)).success;
    expect(history({ roomId: '123456', channel: 'public', afterOffset: 0 })).toBe(true);
    expect(history({ roomId: '123456', channel: 'direct', peerAccountId: 'bob', afterOffset: 3 })).toBe(true);
    expect(history({ roomId: '123456', channel: 'public', afterOffset: -1 })).toBe(false);
    expect(history({ roomId: '123456', channel: 'public', afterOffset: 0, limit: 10 })).toBe(false);
    expect(history({ roomId: '123456', channel: 'direct', afterOffset: 0 })).toBe(false);
  });
});

describe('chat payload contracts', () => {
  it('preserves optional send-time game context in history and pushes without trusting it on send requests', () => {
    const message = { ...entry(1), game: { id: 'game-1', day: 1, phase: 'day' } };
    expect(chatViewSchema.parse(page([message]))).toEqual(page([message]));
    expect(serverMessageSchema.parse({ version: PROTOCOL_VERSION, kind: 'event', type: 'chat.message', roomId: '123456', sequence: 1,
      payload: { channel: 'public', entry: message } })).toMatchObject({ payload: { entry: message } });
    for (const game of [{ ...message.game, day: -1 }, { ...message.game, day: 1.5 }, { ...message.game, phase: 'morning' }]) {
      expect(chatViewSchema.safeParse(page([{ ...message, game }])).success).toBe(false);
    }
    expect(clientRequestSchema.safeParse(envelope('chat.send', { roomId: '123456', channel: 'public', body: 'hello', game: message.game })).success).toBe(false);
  });

  it('keeps chat participants identity-only and rejects avatar resources', () => {
    expect(chatViewSchema.parse(page([entry(1)]))).toEqual(page([entry(1)]));
    expect(chatViewSchema.safeParse(page([{ ...entry(1), sender: { ...alice, avatar: '/api/avatars/alice/0123456789abcdef.png' } }])).success).toBe(false);
    expect(chatViewSchema.safeParse(page([{ ...entry(1), sender: { ...alice, avatarFrameId: 'gold' } }])).success).toBe(false);
  });

  it('separates public and direct pages and keeps direct peers explicit', () => {
    expect(chatViewSchema.parse(page([entry(1), entry(2)]))).toEqual(page([entry(1), entry(2)]));
    const direct = {
      channel: 'direct', peerAccountId: 'bob',
      entries: [directEntry(1)], head: 1, hasMore: true,
    };
    expect(chatViewSchema.parse(direct)).toEqual(direct);
    expect(chatViewSchema.safeParse({ ...page([]), peerAccountId: 'bob' }).success).toBe(false);
    expect(chatViewSchema.safeParse({ ...direct, peerAccountId: undefined }).success).toBe(false);
  });

  it('enforces page size, head and strictly increasing sequence numbers', () => {
    expect(chatViewSchema.safeParse(page([entry(1), entry(1)])).success).toBe(false);
    expect(chatViewSchema.safeParse(page([entry(2), entry(1)])).success).toBe(false);
    expect(chatViewSchema.safeParse({ ...page([entry(1), entry(2)]), head: 1 }).success).toBe(false);
    const fullPage = Array.from({ length: CHAT_PAGE_SIZE }, (_, index) => entry(index + 1));
    expect(chatViewSchema.safeParse(page(fullPage)).success).toBe(true);
    expect(chatViewSchema.safeParse(page([...fullPage, entry(CHAT_PAGE_SIZE + 1)])).success).toBe(false);
  });

  it('rejects direct entries that target their own sender', () => {
    expect(chatViewSchema.safeParse(page([{ ...entry(1), recipient: alice }])).success).toBe(false);
  });

  it('round-trips chat.message through the server message union', () => {
    const event = {
      version: PROTOCOL_VERSION, kind: 'event', type: 'chat.message',
      roomId: '123456', sequence: 4,
      payload: { channel: 'direct', entry: directEntry(2) },
    };
    expect(serverMessageSchema.parse(event)).toEqual(event);
    expect(serverMessageSchema.safeParse({ ...event, payload: { ...event.payload, peerAccountId: 'bob' } }).success).toBe(false);
    expect(serverMessageSchema.safeParse({ ...event, payload: { ...event.payload, entry: { ...directEntry(2), recipient: alice } } }).success).toBe(false);
    expect(serverMessageSchema.safeParse({ ...event, payload: { channel: 'public' } }).success).toBe(false);
  });

  it('keeps existing events parseable', () => {
    const removal = {
      version: PROTOCOL_VERSION, kind: 'event', type: 'room.removed',
      roomId: '123456', sequence: 1, reason: 'kicked',
    };
    expect(removalEventSchema.parse(removal)).toEqual(removal);
    expect(serverMessageSchema.safeParse(removal).success).toBe(true);
  });
});
