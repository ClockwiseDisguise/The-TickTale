import type { Account } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresAccountRepository } from '../src/index.js';
import { createPgliteTestDatabase, migratePgliteTestDatabase } from '../src/testing/index.js';

const alice: Account = {
  sessionEpoch: 0, browserEpoch: 0, browserId: null,
  id: 'account-1' as AccountId, username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', tutorialSeen: false, passwordHash: '$argon2id$fixture', role: 'user', status: 'active', createdAt: 1000, lastActiveAt: null,
};
const avatar = 'data:image/png;base64,iVBORw0KGgo=';
const person = (id: string, username: string, displayName: string, status: Account['status'] = 'active'): Account => ({
  ...alice, id: id as AccountId, username, displayName, email: `${username}@gmail.com`, status,
});

describe('PostgreSQL account repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30000);
  beforeEach(async () => {
    await database.client.exec('TRUNCATE TABLE accounts CASCADE');
    await database.client.exec('DELETE FROM bubble_themes');
    await database.client.exec('DELETE FROM card_backs');
  });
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

  it('并发签发复核浏览器代次，停用后即使重新启用也不能提交旧快照', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    const a = { accountId: alice.id, expectedPasswordHash: alice.passwordHash, sessionEpoch: 0,
      observedBrowserEpoch: 0, browserId: 'a'.repeat(16), browserEpoch: 1 };
    const b = { ...a, browserId: 'b'.repeat(16) };
    const tabs = await Promise.all([repository.commitSession(a), repository.commitSession(a)]);
    expect(tabs.map(tab => tab?.browserEpoch)).toEqual([1, 1]);
    expect(await repository.commitSession(b)).toBeUndefined();
    expect(await repository.commitSession({ ...b, observedBrowserEpoch: 1, browserEpoch: 2 }))
      .toMatchObject({ browserId: b.browserId, browserEpoch: 2 });
    expect(await repository.commitSession(a)).toBeUndefined();
    const unscoped = { ...a, browserId: null, browserEpoch: null };
    expect(await repository.commitSession(unscoped)).toMatchObject({ browserId: b.browserId, browserEpoch: 2 });
    await repository.disable(alice.id);
    await repository.enable(alice.id);
    expect(await repository.commitSession(unscoped)).toBeUndefined();
    expect(await repository.commitSession({ ...unscoped, sessionEpoch: 1 })).toMatchObject({ sessionEpoch: 1 });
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
    const avatarVersion = '0123456789abcdef';
    expect(await repository.updateAvatar(alice.id, avatar, avatarVersion)).toEqual({ ...alice, avatar, avatarVersion });
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);
    expect(await repository.updateAvatar(alice.id, avatar, avatarVersion)).toBeUndefined();
    expect(await repository.findById(alice.id)).toEqual({ ...alice, avatar, avatarVersion, status: 'disabled' });
    expect(await repository.updateAvatar('missing' as AccountId, avatar, avatarVersion)).toBeUndefined();
  });

  it('updates only the records visibility of an active account', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.updateRecordsVisibility(alice.id, 'private')).toEqual({ ...alice, recordsVisibility: 'private' });
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);
    expect(await repository.updateRecordsVisibility(alice.id, 'public')).toBeUndefined();
    expect(await repository.findById(alice.id)).toEqual({ ...alice, recordsVisibility: 'private', status: 'disabled' });
    expect(await repository.updateRecordsVisibility('missing' as AccountId, 'friends')).toBeUndefined();
  });

  it('updates the email atomically and maps the unique constraint to email-taken', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await repository.insert(person('account-2', 'bob', '鲍勃'));

    expect(await repository.updateEmail(alice.id, 'alice.new@gmail.com'))
      .toEqual({ status: 'updated', account: { ...alice, email: 'alice.new@gmail.com' } });
    expect(await repository.updateEmail(alice.id, 'bob@gmail.com')).toEqual({ status: 'email-taken' });
    expect(await repository.findById(alice.id)).toEqual({ ...alice, email: 'alice.new@gmail.com' });
    expect(await repository.updateEmail('missing' as AccountId, 'nobody@gmail.com')).toEqual({ status: 'not-found' });
  });

  it('updates the email of a disabled account', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);

    expect(await repository.updateEmail(alice.id, 'alice.new@gmail.com'))
      .toEqual({ status: 'updated', account: { ...alice, email: 'alice.new@gmail.com', status: 'disabled' } });
  });

  it('resets the password hash without requiring an active account', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.updatePasswordHash(alice.id, '$argon2id$new')).toEqual({ ...alice, sessionEpoch: 1, passwordHash: '$argon2id$new' });
    await database.client.query('UPDATE accounts SET status = $1 WHERE id = $2', ['disabled', alice.id]);
    expect(await repository.updatePasswordHash(alice.id, '$argon2id$disabled'))
      .toEqual({ ...alice, sessionEpoch: 2, passwordHash: '$argon2id$disabled', status: 'disabled' });
    expect(await repository.updatePasswordHash('missing' as AccountId, '$argon2id$x')).toBeUndefined();
  });

  it('disables an account idempotently without overwriting other fields', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.disable(alice.id)).toEqual({ ...alice, sessionEpoch: 1, status: 'disabled' });
    expect(await repository.disable(alice.id)).toEqual({ ...alice, sessionEpoch: 1, status: 'disabled' });
    expect(await repository.updateDisplayName(alice.id, '新昵称')).toBeUndefined();
    expect(await repository.disable('missing' as AccountId)).toBeUndefined();
  });

  it('enables an account idempotently without overwriting other fields', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert({ ...alice, status: 'disabled', role: 'admin', recordsVisibility: 'private' });
    expect(await repository.enable(alice.id)).toEqual({ ...alice, status: 'active', role: 'admin', recordsVisibility: 'private' });
    expect(await repository.enable(alice.id)).toEqual({ ...alice, status: 'active', role: 'admin', recordsVisibility: 'private' });
    expect(await repository.enable('missing' as AccountId)).toBeUndefined();
  });

  it('changes only the role and is idempotent', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.setRole(alice.id, 'admin')).toEqual({ ...alice, role: 'admin' });
    expect(await repository.setRole(alice.id, 'admin')).toEqual({ ...alice, role: 'admin' });
    expect(await repository.setRole(alice.id, 'user')).toEqual(alice);
    expect(await repository.setRole('missing' as AccountId, 'admin')).toBeUndefined();
  });

  it('lists accounts with filters, stable order and pagination totals', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert({ ...person('account-1', 'alice', '爱丽丝'), createdAt: 1000 });
    await repository.insert({ ...person('account-2', 'bob', '鲍勃', 'disabled'), createdAt: 3000 });
    await repository.insert({ ...person('account-3', 'carol', '爱丽丝二号'), createdAt: 2000 });
    await repository.insert({ ...person('account-4', 'dave', '折扣100%'), createdAt: 2000 });

    const all = await repository.list({ offset: 0, limit: 20 });
    expect(all.total).toBe(4);
    expect(all.accounts.map((account) => account.id)).toEqual(['account-2', 'account-3', 'account-4', 'account-1']);

    const active = await repository.list({ status: 'active', offset: 0, limit: 20 });
    expect(active.total).toBe(3);
    expect(active.accounts.map((account) => account.id)).not.toContain('account-2');

    const byUsername = await repository.list({ query: ' ALI ', offset: 0, limit: 20 });
    expect(byUsername.accounts.map((account) => account.id)).toEqual(['account-1']);
    const byEmail = await repository.list({ query: 'CAROL@', offset: 0, limit: 20 });
    expect(byEmail.accounts.map((account) => account.id)).toEqual(['account-3']);
    const byDisplayName = await repository.list({ query: '爱丽丝', offset: 0, limit: 20 });
    expect(byDisplayName.accounts.map((account) => account.id)).toEqual(['account-3', 'account-1']);

    // LIKE 元字符按字面匹配，不能变成通配符。
    expect((await repository.list({ query: '100%', offset: 0, limit: 20 })).accounts.map((account) => account.id))
      .toEqual(['account-4']);

    const page = await repository.list({ offset: 1, limit: 2 });
    expect(page.total).toBe(4);
    expect(page.accounts.map((account) => account.id)).toEqual(['account-3', 'account-4']);
  });

  it('does not run an already applied migration again or lose existing data', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    await migratePgliteTestDatabase(database.db);
    expect(await repository.findById(alice.id)).toEqual(alice);
  });

  it('defaults legacy rows to the user role and book animation and rejects invalid roles', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await database.client.query(
      `INSERT INTO accounts (id, username, email, display_name, records_visibility, password_hash, status, created_at)
       VALUES ($1, $2, $3, $4, 'public', $5, 'active', 1000)`,
      [alice.id, alice.username, alice.email, alice.displayName, alice.passwordHash],
    );
    expect(await repository.findById(alice.id)).toMatchObject({ role: 'user', loadingAnimation: 'book' });
    await expect(database.client.query(
      `INSERT INTO accounts (id, username, email, display_name, records_visibility, password_hash, status, role, created_at)
       VALUES ($1, $2, $3, $4, 'public', $5, 'active', 'owner', 1000)`,
      ['account-2', 'bob', 'bob@gmail.com', '鲍勃', alice.passwordHash],
    )).rejects.toThrow();
  });

  it.each([
    { username: 'ALICE' }, { email: 'ALICE@GMAIL.COM' }, { email: '' },
    { createdAt: -1 }, { status: 'unknown' }, { displayName: '' }, { loadingAnimation: 'unknown' },
    { avatar: 'not-a-data-url' }, { avatar: 'data:image/svg+xml;base64,AAAA' },
  ])('enforces storage constraints: %j', async (change) => {
    const repository = createPostgresAccountRepository(database.db);
    await expect(repository.insert({ ...alice, ...change } as Account)).rejects.toThrow();
  });

  it('persists the animation choice only for active accounts', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await repository.insert(alice);
    expect(await repository.updateLoadingAnimation(alice.id, 'random')).toEqual({ ...alice, loadingAnimation: 'random' });
    await repository.disable(alice.id);
    expect(await repository.updateLoadingAnimation(alice.id, 'moon')).toBeUndefined();
    expect((await repository.findById(alice.id))?.loadingAnimation).toBe('random');
  });

  it('updates the bubble theme reference only for active accounts and clears it on delete', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await database.client.exec(`
      INSERT INTO bubble_themes (id, name, image, version, width, height, slice_top, slice_right, slice_bottom, slice_left,
        scale_bp, text_color, created_at, updated_at, disabled_at)
        VALUES ('warm', '暖白', '${avatar}', '0123456789abcdef', 325, 150, 50, 62, 40, 112, 620, '#1f2933', 1000, 1000, NULL);
    `);
    await repository.insert(alice);

    expect((await repository.updateBubbleTheme(alice.id, 'warm'))?.bubbleThemeId).toBe('warm');
    expect(await repository.updateBubbleTheme(alice.id, 'missing')).toBeUndefined();
    await repository.disable(alice.id);
    expect(await repository.updateBubbleTheme(alice.id, null)).toBeUndefined();

    await repository.clearBubbleThemeReferences('warm');
    expect((await repository.findById(alice.id))?.bubbleThemeId).toBeNull();
  });

  it('updates the card back reference only for active accounts and clears it on delete', async () => {
    const repository = createPostgresAccountRepository(database.db);
    await database.client.exec(`
      INSERT INTO card_backs (id, name, image, version, width, height, created_at, updated_at, disabled_at)
        VALUES ('dusk', '暮色', '${avatar}', '0123456789abcdef', 300, 420, 1000, 1000, NULL);
    `);
    await repository.insert(alice);

    expect((await repository.updateCardBack(alice.id, 'dusk'))?.cardBackId).toBe('dusk');
    expect(await repository.updateCardBack(alice.id, 'missing')).toBeUndefined();
    await repository.disable(alice.id);
    expect(await repository.updateCardBack(alice.id, null)).toBeUndefined();

    await repository.clearCardBackReferences('dusk');
    expect((await repository.findById(alice.id))?.cardBackId).toBeNull();
  });

  it('propagates a closed database instead of returning a missing account', async () => {
    const other = await createPgliteTestDatabase();
    const repository = createPostgresAccountRepository(other.db);
    await other.client.close();
    await expect(repository.findById(alice.id)).rejects.toThrow();
  }, 30000);
});
