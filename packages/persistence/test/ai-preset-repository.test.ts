import type { AiPresetRecord } from '@ticktale/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryAiPresetRepository, createPostgresAiPresetRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const primary: AiPresetRecord = {
  id: 'primary', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
  createdAt: 1000, updatedAt: 1000, disabledAt: null,
};
const local: AiPresetRecord = {
  id: 'local', name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', revision: 1,
  createdAt: 2000, updatedAt: 2000, disabledAt: null,
};

const capablePreset = () => ({
  ...primary,
  capabilities: {
    thinking: true,
    reasoningEfforts: ['low', 'high', 'max'] as ('low' | 'high' | 'max')[],
    maxOutputTokens: 65536,
  },
});

describe('PostgreSQL AI preset repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE ai_presets CASCADE'); });
  afterAll(async () => { await database?.client.close(); });

  it('inserts, reads, lists and physically deletes presets in creation order', async () => {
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

    await repository.update({ ...local, disabledAt: 4000, updatedAt: 4000 });
    const updatedPrimary = {
      ...primary, name: 'Primary v2', baseUrl: 'https://api.example.com/v2', revision: 2, updatedAt: 3000,
    };
    expect(await repository.list(false)).toEqual([updatedPrimary]);
    expect(await repository.list(true)).toHaveLength(2);
    expect(await repository.find(local.id)).toMatchObject({ disabledAt: 4000 });

    // 删除是物理删除：管理员列表与查找都不再返回该记录。
    await repository.delete(local.id);
    expect(await repository.list(false)).toEqual([updatedPrimary]);
    expect(await repository.list(true)).toEqual([updatedPrimary]);
    expect(await repository.find(local.id)).toBeUndefined();
    await expect(repository.delete('missing')).resolves.toBeUndefined();
  });

  it('rejects duplicate ids and leaves missing rows unchanged', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    await repository.insert(primary);
    await expect(repository.insert(primary)).rejects.toThrow();
    await expect(repository.update({ ...primary, id: 'missing' })).resolves.toBeUndefined();
    expect(await repository.find('missing')).toBeUndefined();
  });

  it('preserves declared capabilities when inserting, updating and clearing a preset', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    await repository.insert(capablePreset());

    expect(await repository.find(primary.id)).toMatchObject({
      capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 65536 },
    });
    expect(await repository.list(false)).toMatchObject([{
      capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 65536 },
    }]);

    const updated = {
      ...primary, updatedAt: 2000,
      capabilities: { thinking: true, reasoningEfforts: ['high'] as ('low' | 'high' | 'max')[] },
    };
    await repository.update(updated);
    expect(await repository.find(primary.id)).toEqual(updated);

    const cleared = {
      ...primary, updatedAt: 3000,
      capabilities: { thinking: false, reasoningEfforts: [] },
    };
    await repository.update(cleared);
    expect(await repository.find(primary.id)).toEqual(cleared);
    expect(await repository.list(true)).toEqual([cleared]);
  });

  it('omits capabilities for presets that have never declared them', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    await repository.insert(primary);

    const found = await repository.find(primary.id);
    expect(found).toEqual(primary);
    expect(found).not.toHaveProperty('capabilities');
    expect((await repository.list(false))[0]).not.toHaveProperty('capabilities');
  });

  it('preserves and clears the API docs URL and enforces its length', async () => {
    const repository = createPostgresAiPresetRepository(database.db);
    const withDocs = { ...primary, docsUrl: 'https://docs.example.com/models?lang=zh#chat' };
    await repository.insert(withDocs);
    expect(await repository.find(primary.id)).toEqual(withDocs);

    await repository.update({ ...primary, updatedAt: 2000 });
    expect(await repository.find(primary.id)).toEqual({ ...primary, updatedAt: 2000 });
    expect(await repository.find(primary.id)).not.toHaveProperty('docsUrl');

    await expect(repository.insert({ ...local, docsUrl: '' })).rejects.toThrow();
    await expect(repository.insert({ ...local, id: 'long', docsUrl: 'https://example.com/' + 'a'.repeat(2048) }))
      .rejects.toThrow();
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
    await expect(repository.insert({ ...primary, disabledAt: 999 })).rejects.toThrow();
    await expect(repository.insert({ ...primary, disabledAt: 2000, updatedAt: 2000 })).resolves.toBeUndefined();
  });
});

describe('in-memory AI preset capabilities', () => {
  it('preserves declared capabilities through updates and explicit clearing', async () => {
    const repository = createInMemoryAiPresetRepository();
    await repository.insert(capablePreset());
    expect(await repository.find(primary.id)).toMatchObject({
      capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 65536 },
    });

    const updated = {
      ...primary, updatedAt: 2000,
      capabilities: { thinking: true, reasoningEfforts: ['max'] as ('low' | 'high' | 'max')[] },
    };
    await repository.update(updated);
    expect(await repository.find(primary.id)).toEqual(updated);

    const cleared = {
      ...primary, updatedAt: 3000,
      capabilities: { thinking: false, reasoningEfforts: [] },
    };
    await repository.update(cleared);
    expect(await repository.list(false)).toEqual([cleared]);
  });

  it('omits capabilities for presets that have never declared them', async () => {
    const repository = createInMemoryAiPresetRepository();
    await repository.insert(primary);
    expect(await repository.find(primary.id)).toEqual(primary);
    expect((await repository.list(false))[0]).not.toHaveProperty('capabilities');
  });

  it.each(['insert', 'update'] as const)('isolates nested capabilities supplied to %s', async (write) => {
    const repository = createInMemoryAiPresetRepository();
    if (write === 'update') await repository.insert(primary);
    const supplied = capablePreset();
    await repository[write](supplied);
    supplied.capabilities.thinking = false;
    supplied.capabilities.reasoningEfforts.splice(0);

    expect(await repository.find(primary.id)).toMatchObject({
      capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 65536 },
    });
  });

  it.each(['find', 'list'] as const)('isolates nested capabilities returned from %s', async (read) => {
    const repository = createInMemoryAiPresetRepository();
    await repository.insert(capablePreset());
    const snapshot = (read === 'find'
      ? await repository.find(primary.id)
      : (await repository.list(false))[0]) as ReturnType<typeof capablePreset>;
    snapshot.capabilities.thinking = false;
    snapshot.capabilities.reasoningEfforts.splice(0);

    expect(await repository.find(primary.id)).toMatchObject({
      capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'], maxOutputTokens: 65536 },
    });
  });
});
