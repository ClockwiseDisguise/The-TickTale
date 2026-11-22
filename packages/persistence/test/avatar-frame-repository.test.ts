import type { AvatarFrameRecord } from '@ticktale/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryAvatarFrameRepository, createPostgresAvatarFrameRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const golden: AvatarFrameRecord = {
  id: 'golden', name: '金边', image: 'data:image/png;base64,iVBORw0KGgo=', version: '0123456789abcdef',
  createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const silver: AvatarFrameRecord = {
  ...golden, id: 'silver', name: '银边', version: 'fedcba9876543210', createdAt: 2000, updatedAt: 2000,
};

describe('avatar frame repositories', () => {
  it('keeps the in-memory adapter consistent with the catalog contract', async () => {
    const repository = createInMemoryAvatarFrameRepository();
    await repository.insert(silver);
    await repository.insert(golden);
    expect(await repository.list(true)).toEqual([golden, silver]);
    await repository.update({ ...silver, disabledAt: 3000, updatedAt: 3000 });
    expect(await repository.list(false)).toEqual([golden]);
    expect(await repository.list(true)).toEqual([golden, { ...silver, disabledAt: 3000, updatedAt: 3000 }]);
    await repository.delete('golden');
    expect(await repository.find('golden')).toBeUndefined();
  });

  describe('PostgreSQL adapter', () => {
    let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
    beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
    beforeEach(async () => { await database.client.exec('DELETE FROM accounts; DELETE FROM avatar_frames'); });
    afterAll(async () => { await database?.client.close(); });

    it('inserts, updates, filters and physically deletes frames in creation order', async () => {
      const repository = createPostgresAvatarFrameRepository(database.db);
      await repository.insert(silver);
      await repository.insert(golden);

      expect(await repository.find(golden.id)).toEqual(golden);
      const snapshot = await repository.find(golden.id);
      Object.assign(snapshot!, { name: 'tampered' });
      expect((await repository.find(golden.id))?.name).toBe('金边');

      await repository.update({ ...golden, name: '金边 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 });
      expect(await repository.find(golden.id)).toMatchObject({ name: '金边 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 });

      await repository.update({ ...silver, disabledAt: 4000, updatedAt: 4000 });
      expect(await repository.list(false)).toEqual([{ ...golden, name: '金边 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 }]);
      expect(await repository.list(true)).toHaveLength(2);

      await repository.delete(silver.id);
      expect(await repository.find(silver.id)).toBeUndefined();
    });

    it('enforces id, name, image, version and timestamp constraints', async () => {
      const repository = createPostgresAvatarFrameRepository(database.db);
      await expect(repository.insert({ ...golden, id: 'bad id' })).rejects.toThrow();
      await expect(repository.insert({ ...golden, name: '' })).rejects.toThrow();
      await expect(repository.insert({ ...golden, name: '名'.repeat(25) })).rejects.toThrow();
      await expect(repository.insert({ ...golden, image: 'not-an-image' })).rejects.toThrow();
      await expect(repository.insert({ ...golden, version: 'short' })).rejects.toThrow();
      await expect(repository.insert({ ...golden, updatedAt: 999 })).rejects.toThrow();
      await expect(repository.insert({ ...golden, disabledAt: 999 })).rejects.toThrow();
    });
  });
});
