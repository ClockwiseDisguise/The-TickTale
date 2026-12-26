import { expect, it } from 'vitest';
import { createInMemoryGuestStoryStore, createPostgresGuestStoryStore, type GuestStoryStore } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const initial = () => ({
  key: 'token-digest', code: '42ABCDE12345', ownerId: 'guest-owner', lastSeen: 1000,
  save: {
    id: 'one', createdAt: 900, updatedAt: 1000, name: '游客', version: 1, finished: false,
    data: { gameId: 'original', steps: ['first'] },
  },
  lock: { failures: 0 },
});

async function checkStore(store: GuestStoryStore) {
  const row = initial();
  const { key, code, ownerId } = row;
  expect(await store.put(row, 0)).toBe(true);
  row.save.data.steps.push('later');
  expect(await store.get(key)).toEqual(initial());
  expect(await store.get(code)).toBeUndefined();
  expect(await store.get(ownerId)).toBeUndefined();
  await store.touch(key, 1100);
  await store.touch(key, 1050);
  await store.setLock(key, { failures: 1 });
  expect(await store.get(key)).toEqual({ ...initial(), lastSeen: 1100, lock: { failures: 1 } });
  expect(await store.list()).toEqual([{ key, code, gameId: 'original', lastSeen: 1100, finished: false }]);

  const next = { key, code, ownerId, lastSeen: 1090, save: {
    ...row.save, version: 2, data: { gameId: 'new-game', steps: [] },
  } };
  expect(await store.put(initial(), 0)).toBe(false);
  expect(await store.put({ ...next, ownerId: 'different' }, 1)).toBe(false);
  expect(await Promise.all([store.put(next, 1), store.put(next, 1)]).then(result => result.sort())).toEqual([false, true]);
  expect(await store.get(key)).toEqual({ ...next, lastSeen: 1100 });
  expect(await store.list()).toEqual([{ key, code, gameId: 'new-game', lastSeen: 1100, finished: false }]);

  await store.remove(key);
  await store.touch(key, 1200);
  await store.setLock(key, { failures: 2 });
  expect(await store.put({ ...next, save: { ...next.save, version: 3 } }, 2)).toBe(false);
  expect(await store.get(key)).toBeUndefined();
  expect(await store.list()).toEqual([]);
}

it('游客进度独立于公开编号，清除后拒绝迟到的操作', async () => {
  await checkStore(createInMemoryGuestStoryStore());
});

it('PGlite 无需账号即可持久化游客进度、单独更新交接锁并阻止旧版本写入', async () => {
  const { client, db } = await createPgliteTestDatabase();
  try {
    await checkStore(createPostgresGuestStoryStore(db));
  } finally {
    await client.close();
  }
}, 30_000);
