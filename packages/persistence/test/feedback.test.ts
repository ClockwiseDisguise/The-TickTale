import type { AccountId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createPostgresFeedback } from '../src/feedback.js';
import { createPgliteDatabase, migratePgliteDatabase } from '../src/pglite.js';
import { accounts } from '../src/postgres/schema/index.js';

it('loads feedback and account limits even when filters leave the page empty', async () => {
  const { db, client } = createPgliteDatabase();
  try {
    await migratePgliteDatabase(db);
    const userId = 'alice' as AccountId;
    await db.insert(accounts).values({
      id: userId, username: 'alice', email: 'alice@example.com', displayName: 'Alice',
      passwordHash: 'hash', status: 'active', createdAt: 1,
    });
    const store = createPostgresFeedback(db);
    await store.add({ id: 'a', userId, displayName: 'Alice', kind: 'bug', status: 'working', content: 'test', createdAt: 2 });
    await store.like('a', userId, true);
    await store.block(userId, true);
    expect(await store.list(userId, { mine: true, admin: false, kind: 'role' })).toMatchObject({
      items: [], blocked: true, pending: 1, bans: [],
    });
    expect(await store.list(userId, { mine: false, admin: true, sort: 'likes' })).toMatchObject({
      items: [{ id: 'a', likes: 1, liked: true }], blocked: true, pending: 1,
      bans: [{ userId, displayName: 'Alice' }],
    });
  } finally {
    await client.close();
  }
}, 30000);
