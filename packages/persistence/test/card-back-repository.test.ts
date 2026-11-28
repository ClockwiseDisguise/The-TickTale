import type { CardBackRecord } from '@ticktale/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryCardBackRepository, createPostgresCardBackRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const dusk: CardBackRecord = {
  id: 'dusk', name: '暮色', image: 'data:image/png;base64,iVBORw0KGgo=', version: '0123456789abcdef',
  width: 300, height: 420, createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const night: CardBackRecord = {
  ...dusk, id: 'night', name: '夜色', version: 'fedcba9876543210', createdAt: 2000, updatedAt: 2000,
};

describe('card back repositories', () => {
  it('keeps the in-memory adapter consistent with the catalog contract', async () => {
    const repository = createInMemoryCardBackRepository();
    await repository.insert(night);
    await repository.insert(dusk);
    expect(await repository.list(true)).toEqual([dusk, night]);
    await repository.update({ ...night, disabledAt: 3000, updatedAt: 3000 });
    expect(await repository.list(false)).toEqual([dusk]);
    expect(await repository.list(true)).toEqual([dusk, { ...night, disabledAt: 3000, updatedAt: 3000 }]);
    await repository.delete('dusk');
    expect(await repository.find('dusk')).toBeUndefined();
  });

  describe('PostgreSQL adapter', () => {
    let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
    beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
    beforeEach(async () => { await database.client.exec('DELETE FROM accounts; DELETE FROM card_backs'); });
    afterAll(async () => { await database?.client.close(); });

    it('inserts, updates, filters and physically deletes card backs in creation order', async () => {
      const repository = createPostgresCardBackRepository(database.db);
      await repository.insert(night);
      await repository.insert(dusk);

      expect(await repository.find(dusk.id)).toEqual(dusk);
      const snapshot = await repository.find(dusk.id);
      Object.assign(snapshot!, { name: 'tampered' });
      expect((await repository.find(dusk.id))?.name).toBe('暮色');

      await repository.update({ ...dusk, name: '暮色 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 });
      expect(await repository.find(dusk.id)).toMatchObject({ name: '暮色 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 });

      await repository.update({ ...night, width: 1200, height: 1800, disabledAt: 4000, updatedAt: 4000 });
      expect(await repository.find(night.id)).toMatchObject({ width: 1200, height: 1800, disabledAt: 4000 });
      expect(await repository.list(false)).toEqual([{ ...dusk, name: '暮色 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 }]);
      expect(await repository.list(true)).toHaveLength(2);

      await repository.delete(night.id);
      expect(await repository.find(night.id)).toBeUndefined();
    });

    it('enforces image, name, version and dimension constraints', async () => {
      const repository = createPostgresCardBackRepository(database.db);
      await expect(repository.insert({ ...dusk, id: 'bad id' })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, name: '' })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, name: '名'.repeat(25) })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, image: 'data:image/gif;base64,R0lGODlh' })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, image: 'data:image/jpeg;base64,/9j/4AAQ' })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, version: 'short' })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, width: 0 })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, height: 0 })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, updatedAt: 999 })).rejects.toThrow();
      await expect(repository.insert({ ...dusk, disabledAt: 999 })).rejects.toThrow();
    });

    it('accepts WebP and clears account references when a card back is deleted', async () => {
      const repository = createPostgresCardBackRepository(database.db);
      const webp = { ...dusk, id: 'webp', image: 'data:image/webp;base64,UklGRg==' };
      await repository.insert(webp);
      await database.client.exec(`
        INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
          bubble_theme_id, card_back_id, records_visibility, password_hash, status, role, created_at)
          VALUES ('alice', 'alice', 'alice@gmail.com', '爱丽丝', NULL, NULL, NULL, NULL, 'webp', 'public', 'hash', 'active', 'user', 1000);
      `);
      await repository.delete(webp.id);
      const row = await database.client.query<{ card_back_id: string | null }>(
        "SELECT card_back_id FROM accounts WHERE id = 'alice'",
      );
      expect(row.rows).toEqual([{ card_back_id: null }]);
    });
  });
});
