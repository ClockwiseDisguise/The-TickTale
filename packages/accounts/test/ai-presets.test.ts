import { describe, expect, it } from 'vitest';
import { createAiPresetService, MAX_AI_PRESETS } from '../src/index.js';
import type { AiPresetRepository } from '../src/index.js';
import { createAiPresetTestRepository as createRepository } from './ai-preset-test-kit.js';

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
  it('saves and updates capabilities without invalidating credentials when the address stays the same', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    const capabilities = { thinking: true, reasoningEfforts: ['low', 'high'] as const, maxOutputTokens: 8192 };
    const created = await service.create({ name: 'Custom proxy', baseUrl: 'https://proxy.example/chat/completions', capabilities });
    expect(created.capabilities).toEqual(capabilities);
    tick(2000);
    const cleared = await service.update(created.id, { capabilities: { thinking: false, reasoningEfforts: [] } });
    expect(cleared.capabilities).toEqual({ thinking: false, reasoningEfforts: [] });
    expect(cleared.revision).toBe(1);
    expect(cleared.updatedAt).toBe(2000);
  });

  it.each([
    { thinking: 'yes', reasoningEfforts: [] }, { thinking: true, reasoningEfforts: ['medium'] },
    { thinking: true, reasoningEfforts: ['low', 'low'] }, { thinking: false, reasoningEfforts: [], maxOutputTokens: 0 },
  ])('rejects malformed capabilities %j before writing', async capabilities => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    await expect(service.create({ name: 'Bad', baseUrl: 'https://proxy.example/chat/completions', capabilities: capabilities as never }))
      .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    expect(rows.size).toBe(0);
  });

  it('creates normalized presets with their initial revision', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const first = await service.create({ name: '  Primary  ', baseUrl: 'https://api.example.com/v1/' });
    expect(first).toEqual({
      id: 'preset-1', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
      createdAt: 1_000, updatedAt: 1_000, disabledAt: null,
    });
  });

  it('stores, updates and clears the API docs URL without bumping the revision', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    const created = await service.create({
      name: 'Docs', baseUrl: 'https://api.example.com/v1',
      docsUrl: '  https://docs.example.com/models?lang=zh#chat  ',
    });
    expect(created.docsUrl).toBe('https://docs.example.com/models?lang=zh#chat');
    expect(created.revision).toBe(1);

    tick(2_000);
    const updated = await service.update(created.id, { docsUrl: 'https://docs.example.com/v2' });
    expect(updated.docsUrl).toBe('https://docs.example.com/v2');
    expect(updated.revision).toBe(1);
    expect(updated.updatedAt).toBe(2_000);

    const cleared = await service.update(created.id, { docsUrl: null });
    expect(cleared).not.toHaveProperty('docsUrl');
    expect(cleared.revision).toBe(1);

    const blank = await service.create({ name: 'Blank', baseUrl: 'http://127.0.0.1:11434/v1', docsUrl: '   ' });
    expect(blank).not.toHaveProperty('docsUrl');
  });

  it('rejects unsafe API docs URLs', async () => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    for (const docsUrl of [
      'not a url', 'ftp://docs.example.com', 'javascript:alert(1)',
      'https://user:pass@docs.example.com', `https://docs.example.com/${'a'.repeat(2048)}`, 'https://docs.example.com/\u0000',
    ]) {
      await expect(service.create({ name: 'Bad', baseUrl: 'https://api.example.com/v1', docsUrl }))
        .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    }
    expect(rows.size).toBe(0);
  });

  it('accepts a local endpoint and rejects unsafe preset URLs', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const local = await service.create({ name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1' });
    expect(local.baseUrl).toBe('http://127.0.0.1:11434/v1');

    for (const baseUrl of [
      'https://169.254.169.254/latest', 'http://api.example.com/v1',
      'ftp://api.example.com/v1', 'https://user:pass@api.example.com/v1', 'not a url',
      'https://api.example.com/v1?token=1', 'https://api.example.com/v1#fragment',
    ]) {
      await expect(service.create({ name: 'Bad', baseUrl }))
        .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    }
  });

  it('validates preset names', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    for (const name of ['   ', 'a'.repeat(61), 'a\u0000b', 'a\u202eb']) {
      await expect(service.create({ name, baseUrl: 'https://api.example.com/v1' }))
        .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    }
  });

  it('updates a preset, disables it reversibly and keeps it in admin listings', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    const updated = await service.update('preset-1', { name: 'Renamed', baseUrl: 'https://api2.example.com/v1' });
    expect(updated).toEqual({
      id: 'preset-1', name: 'Renamed', baseUrl: 'https://api2.example.com/v1', revision: 2,
      createdAt: 1_000, updatedAt: 2_000, disabledAt: null,
    });

    tick(3_000);
    const disabled = await service.disable('preset-1');
    expect(disabled.disabledAt).toBe(3_000);
    // 重复禁用幂等。
    expect(await service.disable('preset-1')).toEqual(disabled);
    expect(await service.listAvailable()).toEqual([]);
    expect(await service.list()).toEqual([disabled]);
    // 已禁用条目仍可修正名称与地址，但不会因此自动启用。
    tick(4_000);
    const revised = await service.update('preset-1', {
      name: 'Revised', baseUrl: 'https://api3.example.com/v1',
    });
    expect(revised).toEqual({
      id: 'preset-1', name: 'Revised', baseUrl: 'https://api3.example.com/v1', revision: 3,
      createdAt: 1_000, updatedAt: 4_000, disabledAt: 3_000,
    });
    expect(await service.listAvailable()).toEqual([]);
    // 启用清除禁用标记；修订号因地址变化而递增，旧 key 由账号侧清理。
    tick(5_000);
    const enabled = await service.enable('preset-1');
    expect(enabled).toEqual({
      id: 'preset-1', name: 'Revised', baseUrl: 'https://api3.example.com/v1', revision: 3,
      createdAt: 1_000, updatedAt: 5_000, disabledAt: null,
    });
    expect(await service.listAvailable()).toEqual([enabled]);
    // 重复启用幂等。
    expect(await service.enable('preset-1')).toEqual(enabled);
  });

  it('旧快照不能覆盖清理后的修订号，失败向调用方报告冲突', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const { id } = await service.create({ name: 'First', baseUrl: 'https://model.example' });
    const writes = await Promise.allSettled([service.cleanup(id), service.update(id, { name: 'stale' })]);
    expect(writes[0]).toMatchObject({ status: 'fulfilled', value: { revision: 2 } });
    expect(writes[1]).toMatchObject({ status: 'rejected', reason: { code: 'version-conflict' } });
    expect(await repository.find(id)).toMatchObject({ revision: 2, name: 'First' });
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
      createdAt: 1_000, updatedAt: 3_000, disabledAt: null,
    });
    // 预设仍可选，重复清理继续递增。
    expect(await service.listAvailable()).toEqual([cleaned]);
    expect((await service.cleanup('preset-1')).revision).toBe(3);
    await expect(service.cleanup('missing')).rejects.toMatchObject({ code: 'ai-preset-not-found' });
  });

  it('physically deletes presets and makes further operations return not found', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    // 返回删除前快照，但记录本身不会再被修改。
    expect(await service.delete('preset-1')).toEqual({
      id: 'preset-1', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
      createdAt: 1_000, updatedAt: 1_000, disabledAt: null,
    });
    expect(await repository.find('preset-1')).toBeUndefined();
    expect(await service.list()).toEqual([]);
    expect(await service.listAvailable()).toEqual([]);
    // 记录已不存在：重复删除、编辑与启用都按 not found 处理。
    await expect(service.delete('preset-1')).rejects.toMatchObject({ code: 'ai-preset-not-found' });
    await expect(service.update('preset-1', { name: 'x' })).rejects.toMatchObject({ code: 'ai-preset-not-found' });
    await expect(service.enable('preset-1')).rejects.toMatchObject({ code: 'ai-preset-not-found' });
  });

  it('deleting a disabled preset removes the record', async () => {
    const { repository } = createRepository();
    const { service, tick } = createService(repository);
    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });

    tick(2_000);
    await service.disable('preset-1');
    tick(3_000);
    expect(await service.delete('preset-1')).toMatchObject({ disabledAt: 2_000, updatedAt: 2_000 });
    expect(await service.list()).toEqual([]);
  });

  it('rejects missing presets and empty updates', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await expect(service.disable('missing'))
      .rejects.toMatchObject({ code: 'ai-preset-not-found' });

    await service.create({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });
    await expect(service.update('preset-1', {}))
      .rejects.toMatchObject({ code: 'invalid-ai-preset' });
  });

  it('enforces the active preset limit and frees a slot after disabling', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    for (let index = 0; index < MAX_AI_PRESETS; index += 1) {
      await service.create({ name: `Preset ${index}`, baseUrl: `https://api${index}.example.com/v1` });
    }
    await expect(service.create({ name: 'Extra', baseUrl: 'https://extra.example.com/v1' }))
      .rejects.toMatchObject({ code: 'ai-preset-limit-reached' });

    await service.disable('preset-1');
    await expect(service.create({ name: 'Extra', baseUrl: 'https://extra.example.com/v1' }))
      .resolves.toMatchObject({ id: `preset-${MAX_AI_PRESETS + 1}` });
  });
});
