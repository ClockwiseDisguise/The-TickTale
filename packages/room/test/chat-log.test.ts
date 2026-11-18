import type { AccountId, GameId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  CHAT_ACCOUNT_BURST, CHAT_GAME_ENTRY_BUDGET, CHAT_MESSAGE_MAX_CODE_POINTS, CHAT_RATE_WINDOW_MS,
  createChatLog,
} from '../src/index.js';
import type { ChatChannel } from '../src/index.js';

const GAME = 'game-1' as GameId;

const alice = { accountId: 'alice' as AccountId, displayName: 'Alice' };
const bob = { accountId: 'bob' as AccountId, displayName: 'Bob' };
const charlie = { accountId: 'charlie' as AccountId, displayName: 'Charlie' };

const PUBLIC: ChatChannel = { kind: 'public' };
const toBob: ChatChannel = { kind: 'direct', peer: bob };

function fixture(options: { maxEntries?: number; clock?: { value: number } } = {}) {
  const clock = options.clock ?? { value: 1000 };
  const log = createChatLog({
    gameId: GAME,
    now: () => clock.value,
    ...(options.maxEntries === undefined ? {} : { maxEntries: options.maxEntries }),
  });
  return { log, clock };
}

describe('chat log', () => {
  it('retains sender and recipient avatar snapshots after their profiles change', () => {
    const { log } = fixture();
    const sender = { ...alice, avatar: '/api/avatars/alice/0123456789abcdef.png' };
    const recipient = { ...bob, avatar: '/api/avatars/bob/fedcba9876543210.webp' };
    const sent = log.send(sender, { kind: 'direct', peer: recipient }, 'hello');
    sender.avatar = '/api/avatars/alice/fedcba9876543210.png';
    expect(sent.sender.avatar).toBe('/api/avatars/alice/0123456789abcdef.png');
    expect(log.history(alice.accountId, toBob, { afterOffset: 0, limit: 10 }).entries[0]).toMatchObject({
      sender: { avatar: '/api/avatars/alice/0123456789abcdef.png' },
      recipient: { avatar: '/api/avatars/bob/fedcba9876543210.webp' },
    });
  });

  it('pages a public channel by append offset', () => {
    const { log } = fixture();
    for (let index = 1; index <= 5; index += 1) log.send(alice, PUBLIC, `message ${index}`);

    const first = log.history(bob.accountId, PUBLIC, { afterOffset: 0, limit: 2 });
    expect(first.gameId).toBe(GAME);
    expect(first.head).toBe(5);
    expect(first.hasMore).toBe(true);
    expect(first.entries.map((entry) => [entry.seq, entry.body])).toEqual([[1, 'message 1'], [2, 'message 2']]);
    expect(first.entries[0]!.recipient).toBeUndefined();

    const last = log.history(bob.accountId, PUBLIC, { afterOffset: 4, limit: 2 });
    expect(last.hasMore).toBe(false);
    expect(last.entries.map((entry) => entry.seq)).toEqual([5]);
    expect(log.history(bob.accountId, PUBLIC, { afterOffset: 5, limit: 2 }).entries).toEqual([]);
  });

  it('puts both directions of a pair into the same direct thread', () => {
    const { log } = fixture();
    log.send(alice, toBob, 'hello bob');
    log.send(bob, { kind: 'direct', peer: alice }, 'hello alice');

    const fromAlice = log.history(alice.accountId, toBob, { afterOffset: 0, limit: 10 });
    expect(fromAlice.head).toBe(2);
    expect(fromAlice.entries.map((entry) => entry.sender.accountId)).toEqual(['alice', 'bob']);
    expect(fromAlice.entries.map((entry) => entry.recipient?.accountId)).toEqual(['bob', 'alice']);
    expect(log.history(bob.accountId, { kind: 'direct', peer: alice }, { afterOffset: 0, limit: 10 }))
      .toEqual(fromAlice);
  });

  it('keeps direct threads invisible to public pages and to third parties', () => {
    const { log } = fixture();
    log.send(alice, PUBLIC, 'public one');
    log.send(alice, toBob, 'secret');

    expect(log.history(charlie.accountId, PUBLIC, { afterOffset: 0, limit: 10 }).entries.map((entry) => entry.body))
      .toEqual(['public one']);
    const thirdParty = log.history(charlie.accountId, toBob, { afterOffset: 0, limit: 10 });
    expect(thirdParty.head).toBe(0);
    expect(thirdParty.entries).toEqual([]);
  });

  it('validates offsets, page sizes and self-targeted direct messages', () => {
    const { log } = fixture();
    expect(() => log.history(alice.accountId, PUBLIC, { afterOffset: -1, limit: 10 }))
      .toThrow(expect.objectContaining({ code: 'invalid-request' }));
    expect(() => log.history(alice.accountId, PUBLIC, { afterOffset: 0, limit: 0 }))
      .toThrow(expect.objectContaining({ code: 'invalid-request' }));
    expect(() => log.history(alice.accountId, { kind: 'direct', peer: alice }, { afterOffset: 0, limit: 10 }))
      .toThrow(expect.objectContaining({ code: 'invalid-request' }));
    expect(() => log.send(alice, { kind: 'direct', peer: alice }, 'note to self'))
      .toThrow(expect.objectContaining({ code: 'invalid-request' }));
  });

  it('rejects bodies that are not trimmed single-line NFC text', () => {
    const { log } = fixture();
    for (const body of ['', ' leading', 'trailing ', 'two\nlines', 'bell\u0007', 'e\u0301', 'a'.repeat(CHAT_MESSAGE_MAX_CODE_POINTS + 1)]) {
      expect(() => log.send(alice, PUBLIC, body)).toThrow(expect.objectContaining({ code: 'invalid-request' }));
    }
    expect(log.size).toBe(0);
    expect(log.send(alice, PUBLIC, 'a'.repeat(CHAT_MESSAGE_MAX_CODE_POINTS)).seq).toBe(1);
  });

  it('limits each account to a burst per sliding window', () => {
    const { log, clock } = fixture();
    for (let index = 0; index < CHAT_ACCOUNT_BURST; index += 1) log.send(alice, PUBLIC, `burst ${index}`);
    expect(() => log.send(alice, PUBLIC, 'one too many')).toThrow(expect.objectContaining({ code: 'rate-limited' }));
    expect(log.send(bob, PUBLIC, 'bob is unaffected').seq).toBe(CHAT_ACCOUNT_BURST + 1);

    clock.value += CHAT_RATE_WINDOW_MS;
    expect(log.send(alice, PUBLIC, 'window slid').seq).toBe(CHAT_ACCOUNT_BURST + 2);
  });

  it('stops at the per-game entry budget', () => {
    const { log } = fixture({ maxEntries: 2 });
    log.send(alice, PUBLIC, 'one');
    log.send(alice, toBob, 'two');
    expect(log.size).toBe(2);
    expect(() => log.send(bob, PUBLIC, 'three')).toThrow(expect.objectContaining({ code: 'rate-limited' }));
    expect(CHAT_GAME_ENTRY_BUDGET).toBeGreaterThan(2);
  });

  it('clears entries and rate windows together', () => {
    const { log } = fixture();
    for (let index = 0; index < CHAT_ACCOUNT_BURST; index += 1) log.send(alice, PUBLIC, `burst ${index}`);
    log.clear();
    expect(log.size).toBe(0);
    expect(log.history(alice.accountId, PUBLIC, { afterOffset: 0, limit: 10 }).head).toBe(0);
    expect(log.send(alice, PUBLIC, 'fresh start').seq).toBe(1);
  });

  it('returns copies so readers cannot mutate stored history', () => {
    const { log } = fixture();
    const sent = log.send(alice, toBob, 'original');
    (sent.sender as { displayName: string }).displayName = 'Mallory';
    const page = log.history(alice.accountId, toBob, { afterOffset: 0, limit: 10 });
    (page.entries[0] as { body: string }).body = 'tampered';
    expect(log.history(alice.accountId, toBob, { afterOffset: 0, limit: 10 }).entries[0])
      .toMatchObject({ sender: { displayName: 'Alice' }, body: 'original' });
  });
});
