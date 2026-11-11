import { describe, expect, it } from 'vitest';
import { createAiPresetService, MAX_AI_PRESETS } from '../src/index.js';
import type { AiPresetRecord, AiPresetRepository } from '../src/index.js';

function createRepository() {
  const rows = new Map<string, AiPresetRecord>();
  const repository: AiPresetRepository = {
    async list(includeArchived) {
      return [...rows.values()]
        .filter((entry) => includeArchived
          || (entry.archivedAt === null && entry.invalidatedAt === null))
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((entry) => ({ ...entry }));
    },
    async find(id) {
      const entry = rows.get(id);
      return entry && { ...entry };
    },
    async insert(entry) {
      rows.set(entry.id, { ...entry });
    },
    async update(entry) {
      rows.set(entry.id, { ...entry });
    },
  };
  return { repository, rows };
}

function createService(repository: AiPresetRepository) {
  let now = 1_000;
  let sequence = 0;
  const service = createAiPresetService({
    repository,
    now: () => now,
    presetId: () => `preset-${++sequence}`,
  });
  return { service, tick: (value: number) => { now = value; } };
}

describe('AI preset service', () => {
  it('creates normalized presets and lists them in creation order', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    const first = await service.create({ name: '  Primary  ', baseUrl: 'https://api.example.com/v1/' });
    expect(first).toEqual({
      id: 'preset-1', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
      createdAt: 1_000, updatedAt: 1_000, archivedAt: null, invalidatedAt: null,
    });

    tick(2_000);
    await service.create({ name: 'Backup', baseUrl: 'https://backup.example.com/v1' });
    expect((await service.list()).map((entry) => entry.id)).toEqual(['preset-1', 'preset-2']);
    expect((await service.listAvailable()).map((entry) => entry.name)).toEqual(['Primary', 'Backup']);
  });

  it('accepts local and private endpoints but still rejects metadata targets', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const local = await service.create({ name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1' });
    expect(local.baseUrl).toBe('http://127.0.0.1:11434/v1');
    const internal = await service.create({ name: 'Internal', baseUrl: 'http://ollama.internal/v1' });
    expect(internal.baseUrl).toBe('http://ollama.internal/v1');

    for (const baseUrl of [
      'https://169.254.169.254/latest', 'https://[fe80::1]/v1', 'https://metadata.google.internal/v1',
      'ftp://api.example.com/v1', 'https://user:pass@api.example.com/v1', 'not a url',
      'https://api.example.com/v1?token=1', 'https://api.example.com/v1#fragment',
      // 公网明文会让 API key 以明文过网，要求改用 https。
      'http://api.example.com/v1', 'http://93.184.216.34/v1',
    ]) {
      await expect(service.create({ name: 'Bad', baseUrl }))
        .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    }
  });

  it('validates preset names', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    for (const name of ['', '   ', 'a'.repeat(61), 'a\u0000b', 'a\u202eb']) {
      await expect(service.create({ name, baseUrl: 'https://api.example.com/v1' }))
        .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    }
  });

  it('updates a preset and archives it without dropping it from admin listings', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    const updated = await service.update('preset-1', { name: 'Renamed', baseUrl: 'https://api2.example.com/v1' });
    expect(updated).toEqual({
      id: 'preset-1', name: 'Renamed', baseUrl: 'https://api2.example.com/v1', revision: 2,
      createdAt: 1_000, updatedAt: 2_000, archivedAt: null, invalidatedAt: null,
    });

    tick(3_000);
    const archived = await service.archive('preset-1');
    expect(archived.archivedAt).toBe(3_000);
    // 重复归档幂等。
    expect(await service.archive('preset-1')).toEqual(archived);
    expect(await service.listAvailable()).toEqual([]);
    expect(await service.list()).toEqual([archived]);
    // 已归档条目仍可修正名称与地址，但不会因此解除归档。
    tick(4_000);
    const revised = await service.update('preset-1', {
      name: 'Revised', baseUrl: 'https://api3.example.com/v1',
    });
    expect(revised).toEqual({
      id: 'preset-1', name: 'Revised', baseUrl: 'https://api3.example.com/v1', revision: 3,
      createdAt: 1_000, updatedAt: 4_000, archivedAt: 3_000, invalidatedAt: null,
    });
    expect(await service.listAvailable()).toEqual([]);
  });

  it('increments the revision only when the address changes or credentials are cleaned up', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    // 仅改名不改变地址，旧 key 仍指向同一个服务商。
    const renamed = await service.update('preset-1', { name: 'Renamed' });
    expect(renamed).toMatchObject({ name: 'Renamed', revision: 1, updatedAt: 2_000 });

    // 归一化后地址不变也不递增。
    const sameUrl = await service.update('preset-1', { baseUrl: 'https://api.example.com/v1/' });
    expect(sameUrl.revision).toBe(1);

    tick(3_000);
    const cleaned = await service.cleanup('preset-1');
    expect(cleaned).toEqual({
      id: 'preset-1', name: 'Renamed', baseUrl: 'https://api.example.com/v1', revision: 2,
      createdAt: 1_000, updatedAt: 3_000, archivedAt: null, invalidatedAt: null,
    });
    // 预设仍可选，重复清理继续递增。
    expect(await service.listAvailable()).toEqual([cleaned]);
    expect((await service.cleanup('preset-1')).revision).toBe(3);
    await expect(service.cleanup('missing')).rejects.toMatchObject({ code: 'ai-preset-not-found' });
  });

  it('force-invalidates presets and keeps them out of selection', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    const invalidated = await service.invalidate('preset-1');
    // 失效会自动归档，并保留归档时间。
    expect(invalidated).toEqual({
      id: 'preset-1', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
      createdAt: 1_000, updatedAt: 2_000, archivedAt: 2_000, invalidatedAt: 2_000,
    });
    // 重复失效幂等。
    expect(await service.invalidate('preset-1')).toEqual(invalidated);
    expect(await service.listAvailable()).toEqual([]);
    expect(await service.list()).toEqual([invalidated]);
    // 编辑不会清除失效标记，条目仍不可选。
    tick(3_000);
    const edited = await service.update('preset-1', { baseUrl: 'https://api2.example.com/v1' });
    expect(edited).toMatchObject({
      baseUrl: 'https://api2.example.com/v1', archivedAt: 2_000, invalidatedAt: 2_000, updatedAt: 3_000,
    });
    expect(await service.listAvailable()).toEqual([]);
  });

  it('keeps the original archive timestamp when invalidating an archived preset', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    await service.archive('preset-1');
    tick(3_000);
    const invalidated = await service.invalidate('preset-1');
    expect(invalidated.archivedAt).toBe(2_000);
    expect(invalidated.invalidatedAt).toBe(3_000);
  });

  it('rejects missing presets and empty updates', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await expect(service.update('missing', { name: 'x' }))
      .rejects.toMatchObject({ code: 'ai-preset-not-found' });
    await expect(service.archive('missing'))
      .rejects.toMatchObject({ code: 'ai-preset-not-found' });

    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });
    await expect(service.update('preset-1', {}))
      .rejects.toMatchObject({ code: 'invalid-ai-preset' });
  });

  it('enforces the active preset limit and frees a slot after archiving', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    for (let index = 0; index < MAX_AI_PRESETS; index += 1) {
      await service.create({ name: `Preset ${index}`, baseUrl: `https://api${index}.example.com/v1` });
    }
    await expect(service.create({ name: 'Extra', baseUrl: 'https://extra.example.com/v1' }))
      .rejects.toMatchObject({ code: 'ai-preset-limit-reached' });

    await service.archive('preset-1');
    await expect(service.create({ name: 'Extra', baseUrl: 'https://extra.example.com/v1' }))
      .resolves.toMatchObject({ id: `preset-${MAX_AI_PRESETS + 1}` });
  });
});
