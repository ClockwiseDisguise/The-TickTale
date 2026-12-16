import type { CustomScriptRecord, CustomScriptRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryCustomScriptRepository, createPostgresCustomScriptRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const account = (value: string): AccountId => value as AccountId;

const script = (id: string, overrides: Partial<CustomScriptRecord> = {}): CustomScriptRecord => ({
  id,
  creatorId: account('alice'),
  name: '测试剧本',
  roles: ['washerwoman', 'spy', 'imp'],
  minPlayers: 5,
  maxPlayers: 7,
  derivedFromId: null,
  createdAt: 1_000,
  updatedAt: 1_000,
  ...overrides,
});

const LIMIT = 50;

async function checkPreferenceLifecycle(repository: CustomScriptRepository) {
  const alice = account('alice');
  const bob = account('bob');
  const builtIn = new Set(['tb', 'snv']);
  const prefs = { favorites: ['tb', 'shared', 'snv'], pinned: ['snv', 'shared'] };
  expect(await repository.getPreferences(alice)).toBeUndefined();
  await repository.create(script('shared'), LIMIT);
  expect(await repository.savePreferences(alice, prefs, builtIn)).toBe('saved');
  const stale = { favorites: ['tb'], pinned: ['tb'] };
  expect(await repository.savePreferences(alice, stale, builtIn, stale)).toBe('conflict');
  expect(await repository.savePreferences(alice, prefs, builtIn, prefs)).toBe('saved');
  expect(await repository.savePreferences(bob, prefs, builtIn)).toBe('forbidden');
  expect(await repository.getPreferences(bob)).toBeUndefined();

  await repository.importRef('shared', bob, 1_100, LIMIT);
  expect(await repository.savePreferences(bob, prefs, builtIn)).toBe('saved');
  const snapshot = await repository.getPreferences(bob);
  Object.assign(snapshot!.favorites, { 0: 'mutated' });
  expect(await repository.getPreferences(bob)).toEqual(prefs);

  await repository.update({
    scriptId: 'shared', accountId: bob, name: '副本', roles: ['imp'],
    minPlayers: 5, maxPlayers: 6, updatedAt: 2_000, copyId: 'fork',
  });
  const fork = { favorites: ['tb', 'fork', 'snv'], pinned: ['snv', 'fork'] };
  expect(await repository.savePreferences(bob, prefs, builtIn)).toBe('forbidden');
  expect(await repository.getPreferences(bob)).toEqual(fork);
  expect(await repository.getPreferences(alice)).toEqual(prefs);

  await Promise.all([repository.removeRef('fork', bob), repository.savePreferences(bob, fork, builtIn)]);
  expect(await repository.getPreferences(bob)).toEqual({ favorites: ['tb', 'snv'], pinned: ['snv'] });
  const empty = { favorites: [], pinned: [] };
  expect(await repository.savePreferences(bob, empty, builtIn)).toBe('saved');
  expect(await repository.getPreferences(bob)).toEqual(empty);
}

describe('custom script repositories', () => {
  it('maintains ordered preferences with in-memory references', async () => {
    await checkPreferenceLifecycle(createInMemoryCustomScriptRepository());
  });

  it('keeps the in-memory adapter consistent with the reference lifecycle', async () => {
    const repository = createInMemoryCustomScriptRepository();
    const original = script('script-1');
    expect(await repository.create(original, LIMIT)).toBe('created');
    expect(await repository.find(original.id)).toEqual({ script: original, refCount: 1 });

    expect(await repository.importRef(original.id, account('bob'), 1_100, LIMIT)).toBe('imported');
    expect(await repository.importRef(original.id, account('bob'), 1_200, LIMIT)).toBe('already-held');
    expect((await repository.find(original.id))?.refCount).toBe(2);
    expect(await repository.listMine(account('bob'), { offset: 0, limit: 20 })).toHaveLength(1);

    expect(await repository.removeRef(original.id, account('nobody'))).toBe('absent');
    expect(await repository.removeRef(original.id, account('bob'))).toBe('removed');
    expect((await repository.find(original.id))?.refCount).toBe(1);
    expect(await repository.removeRef(original.id, account('alice'))).toBe('removed');
    expect(await repository.find(original.id)).toBeUndefined();
    expect(await repository.removeRef(original.id, account('alice'))).toBe('not-found');
  });

  describe('PostgreSQL adapter', () => {
    let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
    beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
    beforeEach(async () => {
      await database.client.exec('TRUNCATE TABLE account_script_preferences, custom_script_refs, custom_scripts');
    });
    afterAll(async () => { await database?.client.close(); });

    it('persists preferences through edits and removals, scoped to the account', async () => {
      await database.client.exec(`
        INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
        VALUES ('alice', 'alice', 'alice@example.com', 'Alice', 'test', 'active', 1000),
               ('bob', 'bob', 'bob@example.com', 'Bob', 'test', 'active', 1000)
      `);
      await checkPreferenceLifecycle(createPostgresCustomScriptRepository(database.db));
      const reopened = createPostgresCustomScriptRepository(database.db);
      expect((await reopened.getPreferences(account('alice')))?.pinned).toEqual(['snv', 'shared']);
    });

    it('creates the script and the creator reference in one transaction', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      const original = script('script-1', { roles: ['washerwoman', 'spy', 'imp', 'butler'] });
      expect(await repository.create(original, LIMIT)).toBe('created');

      expect(await repository.find('script-1')).toEqual({ script: original, refCount: 1 });
      expect(await repository.hasRef('script-1', account('alice'))).toBe(true);
      expect(await repository.hasRef('script-1', account('bob'))).toBe(false);

      const snapshot = await repository.find('script-1');
      Object.assign(snapshot!.script, { roles: ['poisoner'] });
      expect((await repository.find('script-1'))?.script.roles).toEqual(['washerwoman', 'spy', 'imp', 'butler']);
    });

    it('imports by reference idempotently and lists by update time', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      await repository.create(script('script-1', { updatedAt: 1_000 }), LIMIT);
      await repository.create(script('script-2', { name: '第二本', createdAt: 2_000, updatedAt: 2_000 }), LIMIT);

      expect(await repository.importRef('script-1', account('bob'), 2_500, LIMIT)).toBe('imported');
      expect(await repository.importRef('script-1', account('bob'), 2_600, LIMIT)).toBe('already-held');
      expect(await repository.importRef('missing', account('bob'), 2_600, LIMIT)).toBe('not-found');
      expect((await repository.find('script-1'))?.refCount).toBe(2);

      expect((await repository.listMine(account('bob'), { offset: 0, limit: 20 })).map((entry) => entry.script.id))
        .toEqual(['script-1']);
      expect((await repository.listMine(account('alice'), { offset: 0, limit: 20 })).map((entry) => entry.script.id))
        .toEqual(['script-2', 'script-1']);
      expect((await repository.listMine(account('alice'), { offset: 1, limit: 20 })).map((entry) => entry.script.id))
        .toEqual(['script-1']);
    });

    it('enforces the per-account reference cap for creation and import', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      expect(await repository.create(script('script-1'), 1)).toBe('created');
      expect(await repository.create(script('script-2'), 1)).toBe('limit-reached');
      expect(await repository.find('script-2')).toBeUndefined();

      await repository.create(script('script-3', { creatorId: account('bob') }), 1);
      expect(await repository.importRef('script-1', account('bob'), 2_000, 1)).toBe('limit-reached');
      expect(await repository.removeRef('script-3', account('bob'))).toBe('removed');
      expect(await repository.importRef('script-1', account('bob'), 2_000, 1)).toBe('imported');
    });

    it('removes only the caller reference and deletes the row when the last reference goes', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      await repository.create(script('script-1'), LIMIT);
      await repository.importRef('script-1', account('bob'), 1_100, LIMIT);

      expect(await repository.removeRef('script-1', account('nobody'))).toBe('absent');
      expect(await repository.find('script-1')).toBeDefined();

      expect(await repository.removeRef('script-1', account('bob'))).toBe('removed');
      expect(await repository.hasRef('script-1', account('alice'))).toBe(true);
      expect((await repository.find('script-1'))?.refCount).toBe(1);
      expect(await repository.removeRef('script-1', account('alice'))).toBe('removed');
      expect(await repository.find('script-1')).toBeUndefined();
      expect(await repository.removeRef('script-1', account('alice'))).toBe('not-found');
    });

    it('updates in place when the caller is the only reference holder', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      await repository.create(script('script-1'), LIMIT);

      const result = await repository.update({
        scriptId: 'script-1', accountId: account('alice'), name: '改名后',
        roles: ['butler', 'imp'], minPlayers: 5, maxPlayers: 6, updatedAt: 3_000, copyId: 'copy-should-be-unused',
      });
      expect(result).toMatchObject({ status: 'updated', refCount: 1, script: { id: 'script-1', name: '改名后', updatedAt: 3_000 } });
      expect(await repository.find('copy-should-be-unused')).toBeUndefined();
      expect(await repository.find('script-1')).toMatchObject({ refCount: 1, script: { roles: ['butler', 'imp'] } });
    });

    it('copies on write when other accounts still hold the original', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      await repository.create(script('script-1'), LIMIT);
      await repository.importRef('script-1', account('bob'), 1_100, LIMIT);

      const result = await repository.update({
        scriptId: 'script-1', accountId: account('bob'), name: '鲍勃的版本',
        roles: ['butler', 'imp', 'spy'], minPlayers: 5, maxPlayers: 8, updatedAt: 4_000, copyId: 'script-copy',
      });
      expect(result).toMatchObject({
        status: 'copied', refCount: 1,
        script: { id: 'script-copy', creatorId: 'bob', name: '鲍勃的版本', derivedFromId: 'script-1', createdAt: 4_000 },
      });

      expect(await repository.find('script-1')).toMatchObject({ refCount: 1, script: { name: '测试剧本', updatedAt: 1_000 } });
      expect(await repository.hasRef('script-1', account('bob'))).toBe(false);
      expect(await repository.hasRef('script-copy', account('bob'))).toBe(true);
      expect((await repository.listMine(account('alice'), { offset: 0, limit: 20 })).map((entry) => entry.script.id))
        .toEqual(['script-1']);
      expect((await repository.listMine(account('bob'), { offset: 0, limit: 20 })).map((entry) => entry.script.id))
        .toEqual(['script-copy']);

      // 原剧本最后一个引用移除后物理删除，副本保留悬空来源指针，与内存实现一致。
      expect(await repository.removeRef('script-1', account('alice'))).toBe('removed');
      expect(await repository.find('script-1')).toBeUndefined();
      expect((await repository.find('script-copy'))?.script.derivedFromId).toBe('script-1');
    });

    it('rejects updates from accounts without a reference', async () => {
      const repository = createPostgresCustomScriptRepository(database.db);
      await repository.create(script('script-1'), LIMIT);

      const result = await repository.update({
        scriptId: 'script-1', accountId: account('bob'), name: 'x',
        roles: ['imp'], minPlayers: 5, maxPlayers: 5, updatedAt: 3_000, copyId: 'copy',
      });
      expect(result).toEqual({ status: 'forbidden' });
      expect(await repository.update({
        scriptId: 'missing', accountId: account('alice'), name: 'x',
        roles: ['imp'], minPlayers: 5, maxPlayers: 5, updatedAt: 3_000, copyId: 'copy',
      })).toEqual({ status: 'not-found' });
    });
  });
});
