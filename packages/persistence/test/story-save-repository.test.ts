import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryStorySaveRepository } from '../src/memory/story-save-repository.js';
import { createPostgresStorySaveRepository } from '../src/postgres/repositories/story-save-repository.js';
import type { StorySave, StorySaveRepository } from '../src/story-save.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const save = (id: string, version = 1, finished = false) => ({
  id, version, finished, name: '周末场', createdAt: 1000, updatedAt: 1000 + version,
  data: { seats: ['甲', '乙'], day: 2 },
}) satisfies StorySave;

describe.each(['memory', 'postgres'])('%s story saves', adapter => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  let repository: StorySaveRepository;
  beforeAll(async () => {
    if (adapter === 'postgres') {
      database = await createPgliteTestDatabase();
      await database.client.exec(`
        INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
        VALUES ('alice', 'alice', 'alice@example.com', 'Alice', 'test', 'active', 1000),
               ('bob', 'bob', 'bob@example.com', 'Bob', 'test', 'active', 1000)
      `);
    }
  }, 30_000);
  afterAll(async () => { await database?.client.close(); });
  beforeEach(async () => {
    if (adapter === 'postgres') {
      await database.client.exec('TRUNCATE story_saves');
      repository = createPostgresStorySaveRepository(database.db);
    } else {
      repository = createInMemoryStorySaveRepository();
    }
  });

  it('isolates owners and snapshots, listing the latest changes first', async () => {
    const original = save('first');
    await repository.put('alice', original, 0);
    original.data.seats.pop();
    expect(await repository.remove('bob', 'first', 1)).toBe(false);
    expect(await repository.put('bob', save('first', 2), 1)).toBe('conflict');
    expect(await repository.put('bob', save('first'), 0)).toBe('saved');
    const [snapshot] = await repository.list('alice');
    expect(snapshot).toEqual(save('first'));
    (snapshot!.data as typeof original.data).seats.pop();
    expect(await repository.list('alice')).toEqual([save('first')]);
    await repository.put('alice', save('copy'), 0);
    const renamed = { ...save('first', 2), name: '周六晚' };
    expect(await repository.put('alice', renamed, 1)).toBe('saved');
    expect(await repository.list('alice')).toEqual([renamed, save('copy')]);
    expect(await repository.list('bob')).toEqual([save('first')]);
  });

  it('rejects competing or stale writes and deletes, including updates after deletion', async () => {
    expect(await repository.put('alice', save('x', 2), 0)).toBe('conflict');
    expect(await repository.put('alice', save('x'), 0)).toBe('saved');
    expect(await repository.put('alice', save('x'), 0)).toBe('conflict');
    const results = await Promise.all(['甲', '乙'].map(name =>
      repository.put('alice', { ...save('x', 2), name }, 1)));
    expect(results.sort()).toEqual(['conflict', 'saved']);
    expect(await repository.remove('alice', 'x', 1)).toBe(false);
    expect(await repository.remove('alice', 'x', 2)).toBe(true);
    expect(await repository.put('alice', save('x', 3), 2)).toBe('conflict');
    expect(await repository.list('alice')).toEqual([]);
  });

  it('atomically limits unfinished saves per owner, including reopened games', async () => {
    for (let i = 0; i < 19; ++i) await repository.put('alice', save(String(i)), 0);
    const results = await Promise.all(['a', 'b'].map(id => repository.put('alice', save(id), 0)));
    expect(results.sort()).toEqual(['limit', 'saved']);
    expect(await repository.put('bob', save('new'), 0)).toBe('saved');
    expect(await repository.put('alice', save('0', 2), 1)).toBe('saved');
    expect(await repository.put('alice', save('done', 1, true), 0)).toBe('saved');
    expect(await repository.put('alice', save('done', 2), 1)).toBe('limit');
    expect(await repository.put('alice', save('0', 3, true), 2)).toBe('saved');
    expect(await repository.put('alice', save('done', 2), 1)).toBe('saved');
    expect((await repository.list('alice')).filter(item => !item.finished)).toHaveLength(20);
  });
});
