import type { AvatarFrameRecord, BubbleThemeRecord, CardBackRecord } from '@ticktale/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createPostgresAvatarFrameRepository, createPostgresBubbleThemeRepository, createPostgresCardBackRepository,
} from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const golden: AvatarFrameRecord = {
  id: 'golden', name: '金边', image: 'data:image/png;base64,iVBORw0KGgo=', version: '0123456789abcdef',
  createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const silver: AvatarFrameRecord = {
  ...golden, id: 'silver', name: '银边', version: 'fedcba9876543210', createdAt: 2000, updatedAt: 2000,
};

const warm: BubbleThemeRecord = {
  id: 'warm', name: '暖白', image: 'data:image/png;base64,iVBORw0KGgo=', version: '0123456789abcdef',
  width: 325, height: 150, sliceTop: 50, sliceRight: 62, sliceBottom: 40, sliceLeft: 112,
  scaleBp: 620, textColor: '#1f2933', createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const cool: BubbleThemeRecord = {
  ...warm, id: 'cool', name: '冷蓝', version: 'fedcba9876543210', createdAt: 2000, updatedAt: 2000,
};

const dusk: CardBackRecord = {
  id: 'dusk', name: '暮色', image: 'data:image/png;base64,iVBORw0KGgo=', version: '0123456789abcdef',
  width: 300, height: 420, createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const night: CardBackRecord = {
  ...dusk, id: 'night', name: '夜色', version: 'fedcba9876543210', createdAt: 2000, updatedAt: 2000,
};

describe('in-memory catalogs', () => {
  it('keeps the avatar frame adapter consistent with the catalog contract', async () => {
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

  it('keeps the bubble theme adapter consistent with the catalog contract', async () => {
    const repository = createInMemoryBubbleThemeRepository();
    await repository.insert(cool);
    await repository.insert(warm);
    expect(await repository.list(true)).toEqual([warm, cool]);
    await repository.update({ ...cool, disabledAt: 3000, updatedAt: 3000 });
    expect(await repository.list(false)).toEqual([warm]);
    expect(await repository.list(true)).toEqual([warm, { ...cool, disabledAt: 3000, updatedAt: 3000 }]);
    await repository.delete('warm');
    expect(await repository.find('warm')).toBeUndefined();
  });

  it('keeps the card back adapter consistent with the catalog contract', async () => {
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
});

describe('PostgreSQL catalogs', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  afterAll(async () => { await database?.client.close(); });

  describe('avatar frame repository', () => {
    beforeEach(async () => { await database.client.exec('DELETE FROM accounts; DELETE FROM avatar_frames'); });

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

  describe('bubble theme repository', () => {
    beforeEach(async () => { await database.client.exec('DELETE FROM accounts; DELETE FROM bubble_themes'); });

    it('inserts, updates, filters and physically deletes themes in creation order', async () => {
      const repository = createPostgresBubbleThemeRepository(database.db);
      await repository.insert(cool);
      await repository.insert(warm);

      expect(await repository.find(warm.id)).toEqual(warm);
      const snapshot = await repository.find(warm.id);
      Object.assign(snapshot!, { name: 'tampered' });
      expect((await repository.find(warm.id))?.name).toBe('暖白');

      await repository.update({ ...warm, name: '暖白 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 });
      expect(await repository.find(warm.id)).toMatchObject({ name: '暖白 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 });

      await repository.update({ ...cool, disabledAt: 4000, updatedAt: 4000 });
      expect(await repository.list(false)).toEqual([{ ...warm, name: '暖白 v2', version: 'aaaaaaaaaaaaaaaa', updatedAt: 3000 }]);
      expect(await repository.list(true)).toHaveLength(2);

      await repository.delete(cool.id);
      expect(await repository.find(cool.id)).toBeUndefined();
    });

    it('enforces image, geometry, slice, scale and color constraints', async () => {
      const repository = createPostgresBubbleThemeRepository(database.db);
      await expect(repository.insert({ ...warm, id: 'bad id' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, name: '' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, name: '名'.repeat(25) })).rejects.toThrow();
      await expect(repository.insert({ ...warm, image: 'data:image/gif;base64,R0lGODlh' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, image: 'data:image/jpeg;base64,/9j/4AAQ' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, version: 'short' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, width: 0 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, height: 0 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, sliceLeft: 263, sliceRight: 62 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, sliceTop: 110, sliceBottom: 40 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, sliceTop: -1 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, scaleBp: 0 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, textColor: '#FFFFFF' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, textColor: '#fff' })).rejects.toThrow();
      await expect(repository.insert({ ...warm, updatedAt: 999 })).rejects.toThrow();
      await expect(repository.insert({ ...warm, disabledAt: 999 })).rejects.toThrow();
    });

    it('accepts WebP and clears account references when a theme is deleted', async () => {
      const repository = createPostgresBubbleThemeRepository(database.db);
      const webp = { ...warm, id: 'webp', image: 'data:image/webp;base64,UklGRg==' };
      await repository.insert(webp);
      await database.client.exec(`
        INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
          bubble_theme_id, records_visibility, password_hash, status, role, created_at)
          VALUES ('alice', 'alice', 'alice@gmail.com', '爱丽丝', NULL, NULL, NULL, 'webp', 'public', 'hash', 'active', 'user', 1000);
      `);
      await repository.delete(webp.id);
      const row = await database.client.query<{ bubble_theme_id: string | null }>(
        "SELECT bubble_theme_id FROM accounts WHERE id = 'alice'",
      );
      expect(row.rows).toEqual([{ bubble_theme_id: null }]);
    });
  });

  describe('card back repository', () => {
    beforeEach(async () => { await database.client.exec('DELETE FROM accounts; DELETE FROM card_backs'); });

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
