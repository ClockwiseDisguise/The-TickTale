import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Account } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createPgliteDatabase, migratePgliteDatabase } from '../src/pglite.js';
import { createPostgresAccountRepository } from '../src/postgres/repositories/account-repository.js';
import { createPostgresStorySaveRepository } from '../src/postgres/repositories/story-save-repository.js';

const alice: Account = {
  sessionEpoch: 0, browserEpoch: 0, browserId: null,
  id: 'account-1' as AccountId, username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', tutorialSeen: false, passwordHash: '$argon2id$fixture', role: 'user', status: 'active', createdAt: 1000, lastActiveAt: null,
};

describe('PGlite database', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('keeps accounts and story saves across restarts when a data directory is set', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ticktale-pglite-'));
    dirs.push(dataDir);

    const save = {
      id: 'first', name: '周末场', createdAt: 1000, updatedAt: 2000, version: 1, finished: false,
      data: { seats: ['甲', '乙'], day: 2 },
    };
    const first = createPgliteDatabase({ dataDir });
    try {
      await migratePgliteDatabase(first.db);
      expect(await createPostgresAccountRepository(first.db).insert(alice)).toBe('inserted');
      expect(await createPostgresStorySaveRepository(first.db).claimDemoHint(alice.id)).toBe(true);
      expect(await createPostgresStorySaveRepository(first.db).put(alice.id, save, 0)).toBe('saved');
    } finally {
      await first.client.close();
    }

    const second = createPgliteDatabase({ dataDir });
    try {
      await migratePgliteDatabase(second.db);
      expect(await createPostgresAccountRepository(second.db).findByUsername('alice')).toEqual(alice);
      expect(await createPostgresStorySaveRepository(second.db).claimDemoHint(alice.id)).toBe(false);
      expect(await createPostgresStorySaveRepository(second.db).list(alice.id)).toEqual([save]);
    } finally {
      await second.client.close();
    }
  }, 30_000);
});
