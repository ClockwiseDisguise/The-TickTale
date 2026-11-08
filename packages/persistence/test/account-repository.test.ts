import type { Account } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresAccountRepository } from '../src/index.js';
import { createPgliteTestDatabase, migratePgliteTestDatabase } from '../src/testing/index.js';

const alice: Account = {
  id: 'account-1' as AccountId, username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, profileHidden: false, passwordHash: '$argon2id$fixture', status: 'active', createdAt: 1000,
};
const avatar = 'data:image/png;base64,iVBORw0KGgo=';
const person = (id: string, username: string, displayName: string, status: Account['status'] = 'active'): Account => ({
  ...alice, id: id as AccountId, username, displayName, email: `${username}@gmail.com`, status,
});

describe('PostgreSQL account repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE accounts'); });
  afterAll(async () => { await database?.client.close(); });

  it('round-trips a persisted account and returns detached snapshots', async () => {
    const repository = createPostgresAccountRepository(database.db);
    expect(await repository.insert(alice)).toBe('inserted');
    expect(await repository.findByUsername('alice')).toEqual(alice);
    const snapshot = await repository.findById(alice.id);
    Object.assign(snapshot!, { displayName: 'tampered' });
    expect(await repository.findById(alice.id)).toEqual(alice);
    expect(await repository.findByUsername('nobody')).toBeUndefined();
  });

  it('finds many accounts, skipping missing ids and keeping disabled rows', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await repository.insert(person('account-2', 'bob', '鲍勃', 'disabled'));
    const rows = await repository.findMany([alice.id, 'account-2' as AccountId, alice.id, 'missing' as AccountId]);
    expect(rows.map((row) => row.id).sort()).toEqual([alice.id, 'account-2'].sort());
    expect(rows.find((row) => row.id === alice.id)).toEqual(alice);
    expect(await repository.findMany([])).toEqual([]);
  });

  it('searches active accounts by username prefix or display name and excludes the viewer', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await repository.insert(person('account-2', 'bob', '爱丽丝的朋友'));
    await repository.insert(person('account-3', 'carol', 'Carol'));
    await repository.insert(person('account-4', 'dave', '爱丽丝', 'disabled'));

    const search = async (query: string, excludeId: string, limit = 20) =>
      (await repository.search(query, { excludeId: excludeId as AccountId, limit })).map((account) => account.username);
    expect(await search('alice', alice.id)).toEqual([]);
    expect(await search('alice', 'account-3')).toEqual(['alice']);
    // ILIKE 与内存实现一致：大小写不敏感。
    expect(await search('ALICE', 'account-2')).toEqual(['alice']);
    expect(await search('爱丽丝', alice.id)).toEqual(['bob']);
    expect(await search('dave', alice.id)).toEqual([]);
  });

  it('orders matches by username and truncates to the requested limit', async () => {
    const repository = createPostgresAccountRepository(database.db);
    for (const [index, username] of ['anna', 'bruno', 'carla'].entries()) {
      await repository.insert(person(`account-${index + 1}`, username, username));
    }
    const search = async (limit: number) =>
      (await repository.search('a', { excludeId: 'missing' as AccountId, limit })).map((account) => account.username);
    expect(await search(20)).toEqual(['anna', 'carla']);
    expect(await search(1)).toEqual(['anna']);
  });

  it('treats LIKE metacharacters as literals', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(person('account-1', 'percent', '折扣100%'));
    await repository.insert(person('account-2', 'plain', '折扣1000'));
    await repository.insert(person('account-3', 'underscore', 'a_b'));
    await repository.insert(person('account-4', 'other', 'axb'));
    await repository.insert(person('account-5', 'backslash', 'back\\slash'));
    await repository.insert(person('account-6', 'slashes', 'backslash'));
    const search = async (query: string) =>
      (await repository.search(query, { excludeId: 'missing' as AccountId, limit: 20 })).map((account) => account.username);
    expect(await search('100%')).toEqual(['percent']);
    expect(await search('a_b')).toEqual(['underscore']);
    expect(await search('\\')).toEqual(['backslash']);
  });

  it('lets the unique constraint choose one winner for concurrent registration', async () => {
    const repository = createPostgresAccountRepository(database.db);
    const results = await Promise.all([
      repository.insert(alice),
      repository.insert({ ...alice, id: 'account-2' as AccountId, email: 'other@gmail.com' }),
    ]);
    expect(results.filter((result) => result === 'inserted')).toHaveLength(1);
    expect(results.filter((result) => result === 'username-taken')).toHaveLength(1);
    expect(await repository.findByUsername('alice')).toMatchObject({ username: 'alice' });
  });

  it('returns email-taken when only the email conflicts', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.insert({
      ...alice, id: 'account-2' as AccountId, username: 'bob',
    })).toBe('email-taken');
    expect(await repository.findByUsername('bob')).toBeUndefined();
  });

  it('does not mistake an id collision for an occupied username', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await expect(repository.insert({ ...alice, username: 'bob', email: 'bob@gmail.com' })).rejects.toThrow();
    expect(await repository.findById(alice.id)).toEqual(alice);
  });

  it('reports the id collision even when the username also conflicts', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await expect(repository.insert(alice)).rejects.toThrow();
    await repository.insert({ ...alice, id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com' });
    await expect(repository.insert({ ...alice, username: 'bob', email: 'bob@gmail.com' })).rejects.toThrow();
    expect(await repository.findById(alice.id)).toEqual(alice);
  });

  it('updates only the nickname of an active account', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.updateDisplayName(alice.id, '新昵称')).toEqual({ ...alice, displayName: '新昵称' });
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);
    expect(await repository.updateDisplayName(alice.id, '越权修改')).toBeUndefined();
    expect(await repository.findById(alice.id)).toEqual({ ...alice, displayName: '新昵称', status: 'disabled' });
    expect(await repository.updateDisplayName('missing' as AccountId, '昵称')).toBeUndefined();
  });

  it('updates only the avatar of an active account', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.updateAvatar(alice.id, avatar)).toEqual({ ...alice, avatar });
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);
    expect(await repository.updateAvatar(alice.id, avatar)).toBeUndefined();
    expect(await repository.findById(alice.id)).toEqual({ ...alice, avatar, status: 'disabled' });
    expect(await repository.updateAvatar('missing' as AccountId, avatar)).toBeUndefined();
  });

  it('updates only the profile visibility of an active account', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.updateProfileHidden(alice.id, true)).toEqual({ ...alice, profileHidden: true });
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);
    expect(await repository.updateProfileHidden(alice.id, false)).toBeUndefined();
    expect(await repository.findById(alice.id)).toEqual({ ...alice, profileHidden: true, status: 'disabled' });
    expect(await repository.updateProfileHidden('missing' as AccountId, true)).toBeUndefined();
  });

  it('disables an account idempotently without overwriting other fields', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.disable(alice.id)).toEqual({ ...alice, status: 'disabled' });
    expect(await repository.disable(alice.id)).toEqual({ ...alice, status: 'disabled' });
    expect(await repository.updateDisplayName(alice.id, '新昵称')).toBeUndefined();
    expect(await repository.disable('missing' as AccountId)).toBeUndefined();
  });

  it('does not run an already applied migration again or lose existing data', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await migratePgliteTestDatabase(database.db);
    expect(await repository.findById(alice.id)).toEqual(alice);
  });

  it.each([
    { username: 'ALICE' }, { email: 'ALICE@GMAIL.COM' }, { email: '' },
    { createdAt: -1 }, { status: 'unknown' }, { displayName: '' },
    { avatar: 'not-a-data-url' }, { avatar: 'data:image/svg+xml;base64,AAAA' },
  ])('enforces storage constraints: %j', async (change) => {
    const repository = createPostgresAccountRepository(database.db);
    await expect(repository.insert({ ...alice, ...change } as Account)).rejects.toThrow();
  });

  it('propagates a closed database instead of returning a missing account', async () => {
    const other = await createPgliteTestDatabase();
    const repository = createPostgresAccountRepository(other.db);
    await other.client.close();
    await expect(repository.findById(alice.id)).rejects.toThrow();
  }, 30000);
});
