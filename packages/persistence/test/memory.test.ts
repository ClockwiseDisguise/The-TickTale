import type { Account, FriendRequest, SessionRecord } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createInMemoryAccountRepository } from '../src/memory/account-repository.js';
import { createInMemoryFriendRepository } from '../src/memory/friend-repository.js';
import { createInMemorySessionStore } from '../src/memory/session-store.js';

const alice: Account = {
  sessionEpoch: 0, browserEpoch: 0, browserId: null,
  id: 'account-1' as AccountId, username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', tutorialSeen: false, passwordHash: '$argon2id$fixture', role: 'user', status: 'active', createdAt: 1000, lastActiveAt: null,
};

describe('in-memory account repository', () => {
  it('round-trips an account and returns detached snapshots', async () => {
    const repository = createInMemoryAccountRepository();
    expect(await repository.insert(alice)).toBe('inserted');
    expect(await repository.findByUsername('alice')).toEqual(alice);
    const snapshot = await repository.findById(alice.id);
    Object.assign(snapshot!, { displayName: 'tampered' });
    expect(await repository.findById(alice.id)).toEqual(alice);
    expect(await repository.findByUsername('nobody')).toBeUndefined();
  });

  it('updates the bubble theme reference and clears it for all accounts', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com' });
    expect((await repository.updateBubbleTheme(alice.id, 'warm'))?.bubbleThemeId).toBe('warm');
    await repository.disable(alice.id);
    expect(await repository.updateBubbleTheme(alice.id, null)).toBeUndefined();
    await repository.clearBubbleThemeReferences('warm');
    expect((await repository.findById(alice.id))?.bubbleThemeId).toBeNull();
    expect((await repository.findById('account-2' as AccountId))?.bubbleThemeId).toBeNull();
  });

  it('updates the card back reference and clears it for all accounts', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com' });
    expect((await repository.updateCardBack(alice.id, 'dusk'))?.cardBackId).toBe('dusk');
    await repository.disable(alice.id);
    expect(await repository.updateCardBack(alice.id, null)).toBeUndefined();
    await repository.clearCardBackReferences('dusk');
    expect((await repository.findById(alice.id))?.cardBackId).toBeNull();
    expect((await repository.findById('account-2' as AccountId))?.cardBackId).toBeNull();
  });

  it('keeps one winner when two inserts share a username', async () => {
    const repository = createInMemoryAccountRepository();
    expect(await repository.insert(alice)).toBe('inserted');
    expect(await repository.insert({
      ...alice, id: 'account-2' as AccountId, email: 'other@gmail.com',
    })).toBe('username-taken');
    expect(await repository.findByUsername('alice')).toMatchObject({ id: alice.id });
  });

  it('keeps one winner when two inserts share an email', async () => {
    const repository = createInMemoryAccountRepository();
    expect(await repository.insert(alice)).toBe('inserted');
    expect(await repository.insert({
      ...alice, id: 'account-2' as AccountId, username: 'bob',
    })).toBe('email-taken');
    expect(await repository.findByUsername('bob')).toBeUndefined();
  });

  it('reports an id collision instead of an occupied username', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    await expect(repository.insert({ ...alice, username: 'bob', email: 'bob@gmail.com' }))
      .rejects.toThrow('account id collision');
    expect(await repository.findByUsername('bob')).toBeUndefined();
  });

  it('updates only the nickname of an active account', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    expect(await repository.updateDisplayName(alice.id, '新昵称')).toEqual({ ...alice, displayName: '新昵称' });
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', status: 'disabled' });
    expect(await repository.updateDisplayName('account-2' as AccountId, '越权修改')).toBeUndefined();
    expect(await repository.updateDisplayName('missing' as AccountId, '昵称')).toBeUndefined();
  });

  it('updates only the records visibility of an active account', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    expect(await repository.updateRecordsVisibility(alice.id, 'private')).toEqual({ ...alice, recordsVisibility: 'private' });
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', status: 'disabled' });
    expect(await repository.updateRecordsVisibility('account-2' as AccountId, 'public')).toBeUndefined();
    expect(await repository.updateRecordsVisibility('missing' as AccountId, 'friends')).toBeUndefined();
  });

  it('updates only the avatar of an active account', async () => {
    const repository = createInMemoryAccountRepository();
    const avatar = 'data:image/png;base64,iVBORw0KGgo=';
    const avatarVersion = '0123456789abcdef';
    await repository.insert(alice);
    expect(await repository.updateAvatar(alice.id, avatar, avatarVersion)).toEqual({ ...alice, avatar, avatarVersion });
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', status: 'disabled' });
    expect(await repository.updateAvatar('account-2' as AccountId, avatar, avatarVersion)).toBeUndefined();
    expect(await repository.updateAvatar('missing' as AccountId, avatar, avatarVersion)).toBeUndefined();
  });

  it('updates the email atomically and keeps the unique index consistent', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com' });

    expect(await repository.updateEmail(alice.id, 'alice.new@gmail.com'))
      .toMatchObject({ status: 'updated', account: { email: 'alice.new@gmail.com' } });
    expect(await repository.updateEmail(alice.id, 'bob@gmail.com')).toEqual({ status: 'email-taken' });
    expect(await repository.updateEmail('missing' as AccountId, 'nobody@gmail.com')).toEqual({ status: 'not-found' });
    // 旧地址在更新后释放，可以被其他账号重新使用。
    expect(await repository.insert({
      ...alice, id: 'account-3' as AccountId, username: 'carol', email: 'alice@gmail.com',
    })).toBe('inserted');
    expect((await repository.findById(alice.id))?.email).toBe('alice.new@gmail.com');
  });

  it('updates the email of a disabled account', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert({ ...alice, status: 'disabled' });

    expect(await repository.updateEmail(alice.id, 'alice.new@gmail.com'))
      .toMatchObject({ status: 'updated', account: { email: 'alice.new@gmail.com', status: 'disabled' } });
  });

  it('resets the password hash of active or disabled accounts', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    await repository.insert({
      ...alice, id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com', status: 'disabled',
    });

    expect(await repository.updatePasswordHash(alice.id, '$argon2id$new')).toEqual({ ...alice, sessionEpoch: 1, passwordHash: '$argon2id$new' });
    expect(await repository.updatePasswordHash('account-2' as AccountId, '$argon2id$bob'))
      .toMatchObject({ status: 'disabled', passwordHash: '$argon2id$bob' });
    expect(await repository.updatePasswordHash('missing' as AccountId, '$argon2id$x')).toBeUndefined();
  });

  it('disables an account idempotently without touching other fields', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    expect(await repository.disable(alice.id)).toEqual({ ...alice, sessionEpoch: 1, status: 'disabled' });
    expect(await repository.disable(alice.id)).toEqual({ ...alice, sessionEpoch: 1, status: 'disabled' });
    expect(await repository.updateDisplayName(alice.id, '新昵称')).toBeUndefined();
    expect(await repository.disable('missing' as AccountId)).toBeUndefined();
  });

  it('enables an account idempotently without touching other fields', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert({ ...alice, status: 'disabled', role: 'admin', recordsVisibility: 'private' });
    expect(await repository.enable(alice.id)).toEqual({ ...alice, status: 'active', role: 'admin', recordsVisibility: 'private' });
    expect(await repository.enable(alice.id)).toEqual({ ...alice, status: 'active', role: 'admin', recordsVisibility: 'private' });
    expect(await repository.enable('missing' as AccountId)).toBeUndefined();
  });

  it('changes only the role and is idempotent', async () => {
    const repository = createInMemoryAccountRepository();
    await repository.insert(alice);
    expect(await repository.setRole(alice.id, 'admin')).toEqual({ ...alice, role: 'admin' });
    expect(await repository.setRole(alice.id, 'admin')).toEqual({ ...alice, role: 'admin' });
    expect(await repository.setRole(alice.id, 'user')).toEqual(alice);
    expect(await repository.setRole('missing' as AccountId, 'admin')).toBeUndefined();
  });

  it('lists accounts with filters, stable order and pagination totals', async () => {
    const repository = createInMemoryAccountRepository();
    const row = (id: string, username: string, displayName: string, createdAt: number, status: Account['status'] = 'active'): Account =>
      ({ ...alice, id: id as AccountId, username, email: `${username}@gmail.com`, displayName, createdAt, status });
    await repository.insert(row('account-1', 'alice', '爱丽丝', 1000));
    await repository.insert(row('account-2', 'bob', '鲍勃', 3000, 'disabled'));
    await repository.insert(row('account-3', 'carol', '爱丽丝二号', 2000));

    const all = await repository.list({ offset: 0, limit: 20 });
    expect(all.total).toBe(3);
    expect(all.accounts.map((account) => account.id)).toEqual(['account-2', 'account-3', 'account-1']);
    expect((await repository.list({ status: 'active', offset: 0, limit: 20 })).total).toBe(2);
    expect((await repository.list({ query: ' ALI ', offset: 0, limit: 20 })).accounts.map((account) => account.id))
      .toEqual(['account-1']);
    expect((await repository.list({ query: '爱丽丝', offset: 0, limit: 20 })).accounts.map((account) => account.id))
      .toEqual(['account-3', 'account-1']);
    const page = await repository.list({ offset: 1, limit: 1 });
    expect(page.total).toBe(3);
    expect(page.accounts.map((account) => account.id)).toEqual(['account-3']);
  });
});

describe('in-memory friend repository', () => {
  const request = (requestId: string, from: string, to: string): FriendRequest => ({
    id: requestId, fromId: from as AccountId, toId: to as AccountId, message: null, createdAt: 1000,
  });
  const limits = { outgoing: 20, incoming: 100 };

  it('removes pending requests in both directions when an account is disabled', async () => {
    const repository = createInMemoryFriendRepository();
    expect(await repository.createRequest(request('request-1', 'account-2', 'account-1'), limits)).toBe('created');
    expect(await repository.createRequest(request('request-2', 'account-1', 'account-3'), limits)).toBe('created');
    expect(await repository.createRequest(request('request-3', 'account-4', 'account-5'), limits)).toBe('created');

    expect(await repository.deleteRequestsFor('account-1' as AccountId)).toBe(2);
    expect(await repository.listIncoming('account-1' as AccountId)).toEqual([]);
    expect(await repository.listOutgoing('account-1' as AccountId)).toEqual([]);
    expect(await repository.listIncoming('account-5' as AccountId)).toHaveLength(1);
    expect(await repository.deleteRequestsFor('account-1' as AccountId)).toBe(0);
  });

  it('keeps remarks private per viewer and clears them with the relation', async () => {
    const repository = createInMemoryFriendRepository();
    await repository.createFriendship('account-1' as AccountId, 'account-2' as AccountId, 1000, 100);
    expect(await repository.setRemark('account-3' as AccountId, 'account-2' as AccountId, 'x')).toBe(false);
    expect(await repository.setRemark('account-1' as AccountId, 'account-2' as AccountId, '老B')).toBe(true);

    expect((await repository.listFriends('account-1' as AccountId))[0]?.remark).toBe('老B');
    expect((await repository.listFriends('account-2' as AccountId))[0]?.remark).toBeNull();
    expect(await repository.findFriendship('account-1' as AccountId, 'account-2' as AccountId)).not.toHaveProperty('remark');

    await repository.deleteFriendship('account-1' as AccountId, 'account-2' as AccountId);
    await repository.createFriendship('account-1' as AccountId, 'account-2' as AccountId, 2000, 100);
    expect((await repository.listFriends('account-1' as AccountId))[0]?.remark).toBeNull();
  });
});

describe('in-memory session store', () => {
  const record: SessionRecord = {
    sessionEpoch: 0, browserEpoch: null, browserId: null,
    tokenHash: 'a'.repeat(64), accountId: 'account-1' as AccountId, createdAt: 1000, expiresAt: 6000,
  };

  it('rejects a duplicate digest without replacing the original session', async () => {
    const store = createInMemorySessionStore();
    expect(await store.insert(record)).toBe(true);
    expect(await store.insert({ ...record, expiresAt: 9000 })).toBe(false);
    expect(await store.find(record.tokenHash)).toEqual(record);
  });

  it('returns snapshots and treats deleting an absent session as a no-op', async () => {
    const store = createInMemorySessionStore();
    await store.insert(record);
    const snapshot = await store.find(record.tokenHash);
    Object.assign(snapshot!, { expiresAt: 0 });
    expect(await store.find(record.tokenHash)).toEqual(record);
    await store.delete(record.tokenHash);
    await store.delete(record.tokenHash);
    expect(await store.find(record.tokenHash)).toBeUndefined();
  });

  it('deletes only the sessions of one account', async () => {
    const store = createInMemorySessionStore();
    const other: SessionRecord = { ...record, tokenHash: 'b'.repeat(64), accountId: 'account-2' as AccountId };
    await store.insert(record);
    await store.insert(other);

    await store.deleteByAccount('account-1' as AccountId);
    expect(await store.find(record.tokenHash)).toBeUndefined();
    expect(await store.find(other.tokenHash)).toEqual(other);

    await store.deleteByAccount('account-1' as AccountId);
    expect(await store.find(other.tokenHash)).toEqual(other);
  });
});
