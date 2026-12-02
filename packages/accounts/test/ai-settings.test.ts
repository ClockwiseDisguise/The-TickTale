import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createAiSettingsService, createCredentialCipher, MAX_AI_MODEL_ENTRIES,
} from '../src/index.js';
import type {
  AiPresetRecord, AiPresetRepository, AiSettingsRecord, AiSettingsRepository,
} from '../src/index.js';

const alice = 'account-alice' as AccountId;
const bob = 'account-bob' as AccountId;
const key = 'sk-live-super-secret';
const cipher = createCredentialCipher(Buffer.alloc(32, 9));

function preset(
  id: string,
  baseUrl: string,
  overrides: Partial<AiPresetRecord> = {},
): AiPresetRecord {
  return {
    id, name: id, baseUrl, revision: 1, createdAt: 1, updatedAt: 1, disabledAt: null, ...overrides,
  };
}

function createRepository() {
  const rows = new Map<AccountId, AiSettingsRecord>();
  const repository: AiSettingsRepository = {
    async find(accountId) {
      const record = rows.get(accountId);
      return record && { ...record };
    },
    async upsert(record) {
      rows.set(record.accountId, { ...record });
    },
    async delete(accountId) {
      rows.delete(accountId);
    },
  };
  return { repository, rows };
}

function createPresetRepository(initial: readonly AiPresetRecord[] = []) {
  const rows = new Map(initial.map((entry) => [entry.id, entry]));
  const repository: AiPresetRepository = {
    async list(includeDisabled) {
      return [...rows.values()]
        .filter((entry) => includeDisabled || entry.disabledAt === null)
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
    async delete(id) {
      rows.delete(id);
    },
  };
  return { repository, rows };
}

function defaultPresets(): readonly AiPresetRecord[] {
  return [
    preset('primary', 'https://api.example.com/v1'),
    preset('backup', 'https://backup.example.com/v1'),
    preset('local', 'http://127.0.0.1:11434/v1'),
  ];
}

function createService(
  repository: AiSettingsRepository,
  presets: AiPresetRepository = createPresetRepository(defaultPresets()).repository,
  withCipher = true,
  activeCipher = cipher,
) {
  let now = 1_000;
  let sequence = 0;
  const service = createAiSettingsService({
    repository,
    presets,
    ...(withCipher ? { cipher: activeCipher } : {}),
    now: () => now,
    entryId: () => `entry-${++sequence}`,
  });
  return { service, tick: (value: number) => { now = value; } };
}

describe('credential cipher', () => {
  it('resolves capabilities from the live preset without copying them into account-owned settings', async () => {
    const { repository, rows } = createRepository();
    const presets = createPresetRepository([preset('primary', 'https://proxy.example/chat/completions', {
      capabilities: { thinking: true, reasoningEfforts: ['low'], maxOutputTokens: 8192 },
    })]);
    const { service } = createService(repository, presets.repository);
    await service.update(alice, [{ presetId: 'primary', model: 'custom-alias', apiKey: key }]);
    expect((await service.credentials(alice))[0]).toHaveProperty('capabilities', {
      thinking: true, reasoningEfforts: ['low'], maxOutputTokens: 8192,
    });
    expect(cipher.decrypt(alice, rows.get(alice)!.payload)).not.toContain('capabilities');
    presets.rows.set('primary', { ...presets.rows.get('primary')!, capabilities: { thinking: false, reasoningEfforts: [] } });
    expect((await service.credentials(alice))[0]).toMatchObject({ apiKey: key, capabilities: { thinking: false, reasoningEfforts: [] } });
  });

  it('round-trips generation settings, preserves omitted values, and explicitly restores defaults', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const saved = await service.update(alice, [{ presetId: 'primary', model: 'deepseek-flash', apiKey: key,
      reasoningEffort: 'low', maxTokens: 2048 }]);
    expect(saved.entries[0]).toMatchObject({ reasoningEffort: 'low', maxTokens: 2048 });
    const id = saved.entries[0]!.id;
    await service.update(alice, [{ id, presetId: 'primary', model: 'deepseek-flash' }]);
    expect((await service.credentials(alice))[0]).toMatchObject({ reasoningEffort: 'low', maxTokens: 2048 });
    const reset = await service.update(alice, [{ id, presetId: 'primary', model: 'deepseek-flash',
      reasoningEffort: 'auto', maxTokens: null }]);
    expect(reset.entries[0]).not.toHaveProperty('reasoningEffort');
    expect(reset.entries[0]).not.toHaveProperty('maxTokens');
    expect((await service.credentials(alice))[0]).not.toHaveProperty('maxTokens');
  });

  it.each([0, -1, 1.5, 393217, Number.NaN])('rejects invalid configured output cap %s before saving', async maxTokens => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    await expect(service.update(alice, [{ presetId: 'primary', model: 'm', apiKey: key, maxTokens }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    expect(rows.size).toBe(0);
  });

  it('rejects a non-string reasoning effort in an otherwise readable encrypted payload', async () => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    rows.set(alice, { accountId: alice, updatedAt: 1, payload: cipher.encrypt(alice, JSON.stringify([{
      id: 'entry-1', presetId: 'primary', presetRevision: 1, model: 'm', apiKey: key, reasoningEffort: ['low'],
    }])) });
    await expect(service.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
  });

  it('round-trips and binds the ciphertext to the account id', () => {
    const sealed = cipher.encrypt(alice, key);
    expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain(key);
    expect(cipher.decrypt(alice, sealed)).toBe(key);
    expect(() => cipher.decrypt(bob, sealed)).toThrow();
  });

  it('rejects tampered ciphertexts and malformed keys', () => {
    const sealed = cipher.encrypt(alice, key);
    const parts = sealed.split('.');
    const tampered = [parts[0], parts[1], parts[2], `${parts[3]!.slice(0, -2)}AA`].join('.');
    expect(() => cipher.decrypt(alice, tampered)).toThrow();
    expect(() => cipher.decrypt(alice, 'v2.a.b.c')).toThrow();
    expect(() => createCredentialCipher(Buffer.alloc(16))).toThrow();
  });
});

describe('AI settings service', () => {
  it('stores encrypted entries and resolves the preset URL on read', async () => {
    const { repository, rows } = createRepository();
    const { service, tick } = createService(repository);
    expect(await service.get(alice)).toEqual({ entries: [], updatedAt: null });

    tick(2_000);
    const saved = await service.update(alice, [{
      presetId: 'primary', model: 'model-a', apiKey: key,
    }]);
    expect(saved).toEqual({
      entries: [{
        id: 'entry-1', presetId: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a',
        hasKey: true, available: true, thinking: 'auto',
      }],
      updatedAt: 2_000,
    });
    expect(await service.get(alice)).toEqual(saved);

    const stored = rows.get(alice)!;
    expect(stored.payload).not.toContain(key);
    expect(stored.payload).not.toContain('api.example.com');
    expect(await service.credentials(alice)).toEqual([{
      id: 'entry-1', presetId: 'primary', provider: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a', apiKey: key,
    }]);
  });

  it('stores explicit thinking modes per entry and keeps auto out of the payload', async () => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [
      { id: 'one', presetId: 'primary', model: 'a', apiKey: 'k', thinking: 'enabled' },
      { id: 'two', presetId: 'backup', model: 'b', apiKey: 'k2', thinking: 'auto' },
      { id: 'three', presetId: 'local', model: 'c', apiKey: 'k3', thinking: 'disabled' },
    ]);

    expect((await service.get(alice)).entries.map(entry => entry.thinking))
      .toEqual(['enabled', 'auto', 'disabled']);
    expect(await service.credentials(alice)).toEqual([
      {
        id: 'one', presetId: 'primary', provider: 'primary', baseUrl: 'https://api.example.com/v1', model: 'a', apiKey: 'k', thinking: 'enabled',
      },
      { id: 'two', presetId: 'backup', provider: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b', apiKey: 'k2' },
      {
        id: 'three', presetId: 'local', provider: 'local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'c', apiKey: 'k3', thinking: 'disabled',
      },
    ]);

    const payload = cipher.decrypt(alice, rows.get(alice)!.payload);
    expect(payload).toContain('"thinking":"enabled"');
    expect(payload).not.toContain('"thinking":"auto"');
  });

  it('inherits the previous thinking mode when omitted and resets it on explicit auto', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [
      { id: 'one', presetId: 'primary', model: 'a', apiKey: 'k', thinking: 'enabled' },
    ]);

    const kept = await service.update(alice, [
      { id: 'one', presetId: 'primary', model: 'a', apiKey: '' },
    ]);
    expect(kept.entries[0]?.thinking).toBe('enabled');
    expect((await service.credentials(alice))[0]).toMatchObject({ thinking: 'enabled' });

    const reset = await service.update(alice, [
      { id: 'one', presetId: 'primary', model: 'a', apiKey: '', thinking: 'auto' },
    ]);
    expect(reset.entries[0]?.thinking).toBe('auto');
    expect((await service.credentials(alice))[0]).not.toHaveProperty('thinking');
  });

  it('reads payloads without thinking as auto and omits it from credentials', async () => {
    const { repository } = createRepository();
    await repository.upsert({
      accountId: alice,
      payload: cipher.encrypt(alice, JSON.stringify([{
        id: 'one', presetId: 'primary', presetRevision: 1, model: 'a', apiKey: 'k',
      }])),
      updatedAt: 1,
    });
    const { service } = createService(repository);
    expect((await service.get(alice)).entries).toEqual([{
      id: 'one', presetId: 'primary', baseUrl: 'https://api.example.com/v1', model: 'a',
      hasKey: true, available: true, thinking: 'auto',
    }]);
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', presetId: 'primary', provider: 'primary', baseUrl: 'https://api.example.com/v1', model: 'a', apiKey: 'k',
    }]);
  });

  it('keeps the old key while the preset is unchanged and invalidates it when the preset changes', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'a', apiKey: 'first-key' }]);

    await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'b', apiKey: '' }]);
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', presetId: 'primary', provider: 'primary', baseUrl: 'https://api.example.com/v1', model: 'b', apiKey: 'first-key',
    }]);

    // 更换预设后旧 key 自动失效，条目保留但等待重新填写。
    const invalidated = await service.update(alice, [{
      id: 'one', presetId: 'backup', model: 'b',
    }]);
    expect(invalidated.entries).toEqual([{
      id: 'one', presetId: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b',
      hasKey: false, available: true, thinking: 'auto',
    }]);
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', presetId: 'backup', provider: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b', apiKey: '',
    }]);

    await service.update(alice, [{ id: 'one', presetId: 'backup', model: 'b', apiKey: 'second-key' }]);
    expect((await service.credentials(alice))[0]?.apiKey).toBe('second-key');
  });

  it('keeps entries on URL changes but clears keys from an older preset revision', async () => {
    const presets = createPresetRepository(defaultPresets());
    const { repository } = createRepository();
    const { service } = createService(repository, presets.repository);
    await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'a', apiKey: 'key' }]);

    // 管理员修改地址时修订号递增，旧 key 可能属于原服务商，不能再发给新地址。
    const current = presets.rows.get('primary')!;
    presets.rows.set('primary', {
      ...current, baseUrl: 'https://api.example.com/v2', revision: 2, updatedAt: 2,
    });
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', presetId: 'primary', provider: 'primary', baseUrl: 'https://api.example.com/v2', model: 'a', apiKey: '',
    }]);
    expect(await service.get(alice)).toMatchObject({
      entries: [{ id: 'one', presetId: 'primary', baseUrl: 'https://api.example.com/v2', hasKey: false, available: true }],
    });

    // 沿用旧条目但显式填写新 key 后恢复。
    const refreshed = await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'a', apiKey: 'new-key' }]);
    expect(refreshed.entries).toEqual([{
      id: 'one', presetId: 'primary', baseUrl: 'https://api.example.com/v2', model: 'a',
      hasKey: true, available: true, thinking: 'auto',
    }]);
    expect((await service.credentials(alice))[0]?.apiKey).toBe('new-key');
  });

  it('clears credentials after an explicit cleanup that keeps the same URL', async () => {
    const presets = createPresetRepository(defaultPresets());
    const { repository } = createRepository();
    const { service } = createService(repository, presets.repository);
    await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'a', apiKey: 'key' }]);

    const current = presets.rows.get('primary')!;
    presets.rows.set('primary', { ...current, revision: current.revision + 1, updatedAt: 2 });
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', presetId: 'primary', provider: 'primary', baseUrl: 'https://api.example.com/v1', model: 'a', apiKey: '',
    }]);
  });

  it('marks entries whose preset is disabled instead of failing the whole configuration', async () => {
    const presets = createPresetRepository(defaultPresets());
    const { repository } = createRepository();
    const { service } = createService(repository, presets.repository);

    await expect(service.update(alice, [{ presetId: 'missing', model: 'm', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });

    await service.update(alice, [
      { id: 'one', presetId: 'primary', model: 'm', apiKey: 'k' },
      { id: 'two', presetId: 'backup', model: 'b', apiKey: 'k2' },
    ]);
    const primary = presets.rows.get('primary')!;
    presets.rows.set('primary', { ...primary, disabledAt: 5, updatedAt: 5 });

    // 禁用只影响引用该预设的条目：配置整体照常可读，其他条目仍可用。
    expect((await service.get(alice)).entries).toEqual([
      { id: 'one', presetId: 'primary', baseUrl: null, model: 'm', hasKey: true, available: false, thinking: 'auto' },
      {
        id: 'two', presetId: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b',
        hasKey: true, available: true, thinking: 'auto',
      },
    ]);
    expect(await service.credentials(alice)).toEqual([{
      id: 'two', presetId: 'backup', provider: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b', apiKey: 'k2',
    }]);
    // 存量条目在禁用期间不能沿用旧 key 保存，新条目也不能引用禁用预设。
    await expect(service.update(alice, [{ id: 'one', presetId: 'primary', model: 'm2', apiKey: '' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(service.update(alice, [{ id: 'three', presetId: 'primary', model: 'm', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });

    // 重新启用后修订号未变，既有 key 恢复可用。
    presets.rows.set('primary', { ...primary, disabledAt: null, updatedAt: 6 });
    expect(await service.get(alice)).toMatchObject({
      entries: [
        { id: 'one', baseUrl: 'https://api.example.com/v1', hasKey: true, available: true },
        { id: 'two', available: true },
      ],
    });
    const kept = await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'm2', apiKey: '' }]);
    expect(kept.entries).toEqual([{
      id: 'one', presetId: 'primary', baseUrl: 'https://api.example.com/v1', model: 'm2',
      hasKey: true, available: true, thinking: 'auto',
    }]);
  });

  it('marks entries whose preset was deleted as unavailable without hiding the rest', async () => {
    const presets = createPresetRepository(defaultPresets());
    const { repository } = createRepository();
    const { service } = createService(repository, presets.repository);

    await service.update(alice, [{ id: 'one', presetId: 'primary', model: 'm', apiKey: 'k' }]);
    // 管理员物理删除预设后，条目保存的 presetRevision 已无对应预设。
    presets.rows.delete('primary');

    // 条目保留并标记不可用，整份配置不再因此报错；provider 也不会拿到该条目。
    expect((await service.get(alice)).entries).toEqual([{
      id: 'one', presetId: 'primary', baseUrl: null, model: 'm', hasKey: true, available: false, thinking: 'auto',
    }]);
    expect(await service.credentials(alice)).toEqual([]);
    // 即使重新填写 key，也不允许继续引用已删除的预设。
    await expect(service.update(alice, [{
      id: 'one', presetId: 'primary', model: 'm', apiKey: 'new-key',
    }])).rejects.toMatchObject({ code: 'invalid-ai-settings' });

    // 整组改选其他预设并重新填写全部 key 即可恢复。
    const recovered = await service.update(alice, [{
      id: 'one', presetId: 'backup', model: 'm', apiKey: 'new-key',
    }]);
    expect(recovered.entries).toEqual([{
      id: 'one', presetId: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'm',
      hasKey: true, available: true, thinking: 'auto',
    }]);
  });

  it('marks entries with unsafe or missing presets as unavailable instead of unreadable', async () => {
    const presets = createPresetRepository([
      ...defaultPresets(),
      preset('unsafe', 'https://169.254.169.254/latest'),
    ]);
    const { repository } = createRepository();
    const { service } = createService(repository, presets.repository);

    await expect(service.update(alice, [{ presetId: 'unsafe', model: 'm', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });

    await repository.upsert({
      accountId: alice,
      payload: cipher.encrypt(alice, JSON.stringify([{
        id: 'one', presetId: 'unsafe', presetRevision: 1, model: 'm', apiKey: 'k',
      }])),
      updatedAt: 1,
    });
    expect((await service.get(alice)).entries).toEqual([{
      id: 'one', presetId: 'unsafe', baseUrl: null, model: 'm', hasKey: true, available: false, thinking: 'auto',
    }]);

    await repository.upsert({
      accountId: alice,
      payload: cipher.encrypt(alice, JSON.stringify([{
        id: 'one', presetId: 'gone', presetRevision: 1, model: 'm', apiKey: 'k',
      }])),
      updatedAt: 1,
    });
    expect((await service.get(alice)).entries).toEqual([{
      id: 'one', presetId: 'gone', baseUrl: null, model: 'm', hasKey: true, available: false, thinking: 'auto',
    }]);
    expect(await service.credentials(alice)).toEqual([]);
  });

  it('requires a key for new entries and rejects duplicate ids and invalid preset ids', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await expect(service.update(alice, [{ id: 'missing', presetId: 'primary', model: 'a' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });

    await expect(service.update(alice, [
      { id: 'same', presetId: 'primary', model: 'a', apiKey: 'k' },
      { id: 'same', presetId: 'backup', model: 'b', apiKey: 'k' },
    ])).rejects.toMatchObject({ code: 'invalid-ai-settings' });

    await expect(service.update(alice, [{ presetId: 'bad id', model: 'a', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
  });

  it('enforces entry count and validates model and key shapes', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const entry = (index: number) => ({ id: `e${index}`, presetId: 'primary', model: 'm', apiKey: 'k' });

    await expect(service.update(alice, Array.from({ length: MAX_AI_MODEL_ENTRIES + 1 }, (_, index) => entry(index))))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(service.update(alice, [{ presetId: 'primary', model: ' ', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(service.update(alice, [{ presetId: 'primary', model: 'm', apiKey: 'k'.repeat(513) }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
  });

  it('accepts local presets maintained by administrators', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const saved = await service.update(alice, [{ presetId: 'local', model: 'm', apiKey: 'k' }]);
    expect(saved.entries[0]).toMatchObject({
      presetId: 'local', baseUrl: 'http://127.0.0.1:11434/v1', hasKey: true, available: true,
    });
  });

  it('rejects stored payloads that violate the same entry rules as user input', async () => {
    const entries = (override: Record<string, unknown>) => [{
      id: 'one', presetId: 'primary', presetRevision: 1, model: 'm', apiKey: 'k', ...override,
    }];
    for (const stored of [
      [],
      [...entries({}), ...entries({})],
      entries({ model: 'x'.repeat(101) }),
      entries({ model: 'a\u0000b' }),
      entries({ apiKey: 'k\u202e' }),
      entries({ presetId: 'bad id' }),
      entries({ presetRevision: 0 }),
      entries({ presetRevision: 1.5 }),
      entries({ thinking: 'auto' }),
      entries({ thinking: 'sometimes' }),
    ]) {
      const { repository } = createRepository();
      await repository.upsert({
        accountId: alice, payload: cipher.encrypt(alice, JSON.stringify(stored)), updatedAt: 1,
      });
      await expect(createService(repository).service.get(alice))
        .rejects.toMatchObject({ code: 'ai-settings-unreadable' });
    }
  });

  it('clears settings without the master key and still refuses reads', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [{ presetId: 'primary', model: 'm', apiKey: 'k' }]);

    const disabled = createService(repository, undefined, false).service;
    await expect(disabled.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unavailable' });
    await expect(disabled.update(alice, [{ presetId: 'primary', model: 'm', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'ai-settings-unavailable' });
    // 删除无需解密：主密钥缺失时仍允许清空配置，避免用户被锁死。
    await expect(disabled.clear(alice)).resolves.toBeUndefined();
    expect(await service.get(alice)).toEqual({ entries: [], updatedAt: null });
  });

  it('surfaces corrupted stored payloads as unreadable instead of silently resetting', async () => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [{ presetId: 'primary', model: 'm', apiKey: 'k' }]);
    const record = rows.get(alice)!;
    rows.set(alice, { ...record, payload: cipher.encrypt(alice, '{not json') });
    await expect(service.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
  });

  it('reports old-key records as unreadable and overwrites them when every entry supplies a key', async () => {
    const { repository } = createRepository();
    await createService(repository).service.update(alice, [{
      id: 'one', presetId: 'primary', model: 'a', apiKey: 'old-key',
    }]);

    // 模拟主密钥轮换：同一份存储改用新密钥解密。
    const rotated = createService(
      repository, undefined, true, createCredentialCipher(Buffer.alloc(32, 10)),
    ).service;
    await expect(rotated.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
    await expect(rotated.credentials(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
    // 省略 key 需要旧记录，无法安全沿用。
    await expect(rotated.update(alice, [{ id: 'one', presetId: 'primary', model: 'a' }]))
      .rejects.toMatchObject({ code: 'ai-settings-unreadable' });

    const recovered = await rotated.update(alice, [{
      id: 'one', presetId: 'backup', model: 'b', apiKey: 'new-key',
    }]);
    expect(recovered.entries).toEqual([{
      id: 'one', presetId: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b',
      hasKey: true, available: true, thinking: 'auto',
    }]);
    expect(await rotated.credentials(alice)).toEqual([{
      id: 'one', presetId: 'backup', provider: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'b', apiKey: 'new-key',
    }]);
  });
});
