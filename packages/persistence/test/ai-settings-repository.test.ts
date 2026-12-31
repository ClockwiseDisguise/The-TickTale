import type { Account } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createPostgresAccountRepository, createPostgresAiSettingsRepository,
} from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const alice: Account = {
  sessionEpoch: 0, browserEpoch: 0, browserId: null,
  id: 'account-1' as AccountId, username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', tutorialSeen: false, passwordHash: '$argon2id$fixture',
  role: 'user', status: 'active', createdAt: 1000, lastActiveAt: null,
};

describe('PostgreSQL AI settings repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE accounts CASCADE'); });
  afterAll(async () => { await database?.client.close(); });

  it('upserts, reads detached snapshots and deletes a single account row', async () => {
    await createPostgresAccountRepository(database.db).insert(alice);
    const repository = createPostgresAiSettingsRepository(database.db);
    expect(await repository.find(alice.id)).toBeUndefined();

    await repository.upsert({ accountId: alice.id, payload: 'v1.first', updatedAt: 1000 });
    const snapshot = await repository.find(alice.id);
    expect(snapshot).toEqual({ accountId: alice.id, payload: 'v1.first', updatedAt: 1000 });
    Object.assign(snapshot!, { payload: 'tampered' });
    expect((await repository.find(alice.id))?.payload).toBe('v1.first');

    await repository.upsert({ accountId: alice.id, payload: 'v1.second', updatedAt: 2000 });
    expect(await repository.find(alice.id)).toEqual({ accountId: alice.id, payload: 'v1.second', updatedAt: 2000 });

    await repository.delete(alice.id);
    expect(await repository.find(alice.id)).toBeUndefined();
    await expect(repository.delete(alice.id)).resolves.toBeUndefined();
  });

  it('cascades when the account row is deleted', async () => {
    const accounts = createPostgresAccountRepository(database.db);
    await accounts.insert(alice);
    await createPostgresAiSettingsRepository(database.db)
      .upsert({ accountId: alice.id, payload: 'v1.payload', updatedAt: 1000 });

    await database.client.exec(`DELETE FROM accounts WHERE id = '${alice.id}'`);
    const rows = await database.client.query('SELECT account_id FROM account_ai_settings');
    expect(rows.rows).toEqual([]);
  });

  it('rejects empty payloads and unsafe timestamps', async () => {
    await createPostgresAccountRepository(database.db).insert(alice);
    const repository = createPostgresAiSettingsRepository(database.db);
    await expect(repository.upsert({ accountId: alice.id, payload: '', updatedAt: 1000 })).rejects.toThrow();
    await expect(repository.upsert({ accountId: alice.id, payload: 'v1.payload', updatedAt: -1 })).rejects.toThrow();
    await expect(repository.upsert({ accountId: 'missing' as typeof alice.id, payload: 'v1.payload', updatedAt: 1000 })).rejects.toThrow();
  });
});
