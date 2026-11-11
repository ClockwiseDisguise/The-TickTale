import type { AiPresetRecord } from '@ticktale/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresAiPresetRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const primary: AiPresetRecord = {
  id: 'primary', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
  createdAt: 1000, updatedAt: 1000, archivedAt: null, invalidatedAt: null,
};
const local: AiPresetRecord = {
  id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', revision: 1,
  createdAt: 2000, updatedAt: 2000, archivedAt: null, invalidatedAt: null,
};

describe('PostgreSQL AI preset repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE ai_presets'); });
  afterAll(async () => { await database?.client.close(); });

  it('inserts, reads and lists active or archived presets in creation order', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    await repository.insert(local);
    await repository.insert(primary);

    expect(await repository.find(primary.id)).toEqual(primary);
    const snapshot = await repository.find(primary.id);
    Object.assign(snapshot!, { name: 'tampered' });
    expect((await repository.find(primary.id))?.name).toBe('Primary');

    expect(await repository.list(false)).toEqual([primary, local]);
    expect(await repository.list(true)).toEqual([primary, local]);

    await repository.update({
      ...primary, name: 'Primary v2', baseUrl: 'https://api.example.com/v2', revision: 2, updatedAt: 3000,
    });
    expect(await repository.find(primary.id)).toMatchObject({
      name: 'Primary v2', baseUrl: 'https://api.example.com/v2', revision: 2, updatedAt: 3000,
    });

    await repository.update({ ...local, archivedAt: 4000, updatedAt: 4000 });
    const updatedPrimary = {
      ...primary, name: 'Primary v2', baseUrl: 'https://api.example.com/v2', revision: 2, updatedAt: 3000,
    };
    expect(await repository.list(false)).toEqual([updatedPrimary]);
    expect(await repository.list(true)).toHaveLength(2);
    expect(await repository.find(local.id)).toMatchObject({ archivedAt: 4000 });

    // 失效条目自动归档后既不出现在可选列表，也不影响管理员列表。
    await repository.update({ ...local, invalidatedAt: 5000, archivedAt: 4000, updatedAt: 5000 });
    expect(await repository.list(false)).toEqual([updatedPrimary]);
    expect(await repository.list(true)).toHaveLength(2);
    expect(await repository.find(local.id)).toMatchObject({ invalidatedAt: 5000 });
  });

  it('rejects duplicate ids and leaves missing rows unchanged', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    await repository.insert(primary);
    await expect(repository.insert(primary)).rejects.toThrow();
    await expect(repository.update({ ...primary, id: 'missing' })).resolves.toBeUndefined();
    expect(await repository.find('missing')).toBeUndefined();
  });

  it('enforces id, name, url and timestamp constraints', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    await expect(repository.insert({ ...primary, id: 'bad id' })).rejects.toThrow();
    await expect(repository.insert({ ...primary, name: '' })).rejects.toThrow();
    await expect(repository.insert({ ...primary, name: '名'.repeat(61) })).rejects.toThrow();
    await expect(repository.insert({ ...primary, baseUrl: '' })).rejects.toThrow();
    await expect(repository.insert({ ...primary, baseUrl: 'https://example.com/' + 'a'.repeat(2048) }))
      .rejects.toThrow();
    // 修订号从 1 开始，且必须落在安全整数内。
    await expect(repository.insert({ ...primary, revision: 0 })).rejects.toThrow();
    await expect(repository.insert({ ...primary, revision: Number.MAX_SAFE_INTEGER + 1 })).rejects.toThrow();
    await expect(repository.insert({ ...primary, updatedAt: 999 })).rejects.toThrow();
    await expect(repository.insert({ ...primary, archivedAt: 999 })).rejects.toThrow();
    // 失效必然发生在归档之后。
    await expect(repository.insert({ ...primary, invalidatedAt: 2000 })).rejects.toThrow();
    await expect(repository.insert({ ...primary, archivedAt: 2000, invalidatedAt: 1999 })).rejects.toThrow();
    await expect(repository.insert({ ...primary, archivedAt: 2000, invalidatedAt: 3000, updatedAt: 3000 }))
      .resolves.toBeUndefined();
  });
});
