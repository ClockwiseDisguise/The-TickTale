import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createAiSettingsService, createCredentialCipher, MAX_AI_MODEL_ENTRIES,
  normalizeBaseUrl, resolveAllowedAddresses,
} from '../src/index.js';
import type { AiSettingsRecord, AiSettingsRepository, BaseUrlPolicy } from '../src/index.js';

const alice = 'account-alice' as AccountId;
const bob = 'account-bob' as AccountId;
const key = 'sk-live-super-secret';
const cipher = createCredentialCipher(Buffer.alloc(32, 9));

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

function createService(
  repository: AiSettingsRepository,
  withCipher = true,
  activeCipher = cipher,
) {
  let now = 1_000;
  let sequence = 0;
  const service = createAiSettingsService({
    repository,
    ...(withCipher ? { cipher: activeCipher } : {}),
    now: () => now,
    entryId: () => `entry-${++sequence}`,
  });
  return { service, tick: (value: number) => { now = value; } };
}

describe('credential cipher', () => {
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

describe('AI base URL policy', () => {
  const userPolicy: BaseUrlPolicy = { allowPrivate: false, allowIpLiteral: false };
  const trustedPolicy: BaseUrlPolicy = { allowPrivate: true, allowIpLiteral: true };

  function expectInvalidBaseUrl(value: string, policy: BaseUrlPolicy): void {
    try {
      normalizeBaseUrl(value, policy);
    } catch (error) {
      expect((error as { code?: string }).code).toBe('invalid-ai-settings');
      return;
    }
    throw new Error(`expected ${value} to be rejected`);
  }

  it('blocks metadata and link-local endpoints even when private access is enabled', () => {
    for (const value of [
      'http://169.254.169.254/latest',
      'https://169.254.169.254/latest',
      'https://[fe80::1]/v1',
      'https://[::ffff:169.254.169.254]/v1',
      'https://[::ffff:a9fe:a9fe]/v1',
      // IPv4-translated 形式（0xffff 在第 8-9 字节）同样不得绕过元数据拦截。
      'https://[::ffff:0:a9fe:a9fe]/v1',
      'https://100.100.100.200/latest',
      'https://[fd00:ec2::254]/latest',
      'https://metadata.google.internal./v1',
      'https://metadata.tencentyun.com/v1',
    ]) {
      expectInvalidBaseUrl(value, trustedPolicy);
    }
  });

  it('requires an explicit opt-in for loopback and private addresses', () => {
    for (const value of [
      'https://127.0.0.1:11434/v1', 'https://10.0.0.5/v1', 'https://172.20.0.1/v1',
      'https://192.168.1.2/v1', 'https://[::1]:11434/v1', 'https://[fc00::1]/v1',
      'https://[fec0::1]/v1', 'https://[::ffff:0:127.0.0.1]/v1',
    ]) {
      expectInvalidBaseUrl(value, userPolicy);
      expect(normalizeBaseUrl(value, trustedPolicy)).toContain('/v1');
    }
    expect(normalizeBaseUrl('http://127.0.0.1:11434/v1', trustedPolicy)).toBe('http://127.0.0.1:11434/v1');
  });

  it('rejects URLs whose normalized form exceeds the length limit', () => {
    const longPath = `https://a.example/${'例'.repeat(700)}`;
    expect(longPath.length).toBeLessThanOrEqual(2048);
    expectInvalidBaseUrl(longPath, userPolicy);
    expectInvalidBaseUrl(`https://a.example/${'a'.repeat(2048)}`, userPolicy);
  });

  it('rejects IP literals and plaintext http for account settings', () => {
    for (const value of ['https://93.184.216.34/v1', 'https://[2606:2800:220:1:248:1893:25c8:1946]/v1']) {
      expectInvalidBaseUrl(value, userPolicy);
      expect(normalizeBaseUrl(value, trustedPolicy)).toContain('/v1');
    }
    expectInvalidBaseUrl('http://api.example.com/v1', userPolicy);
    expect(normalizeBaseUrl('http://api.example.com/v1', trustedPolicy)).toBe('http://api.example.com/v1');
    expect(normalizeBaseUrl('https://api.example.com/v1/', userPolicy)).toBe('https://api.example.com/v1');
  });

  it('validates resolved addresses so hostnames cannot smuggle internal targets', async () => {
    await expect(resolveAllowedAddresses('127.0.0.1', userPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    expect(await resolveAllowedAddresses('127.0.0.1', trustedPolicy)).toEqual(['127.0.0.1']);
    await expect(resolveAllowedAddresses('169.254.169.254', trustedPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(resolveAllowedAddresses('::ffff:169.254.169.254', trustedPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(resolveAllowedAddresses('::ffff:0:a9fe:a9fe', trustedPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(resolveAllowedAddresses('fec0::1', userPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    expect(await resolveAllowedAddresses('fec0::1', trustedPolicy)).toEqual(['fec0::1']);
    await expect(resolveAllowedAddresses('::ffff:0:127.0.0.1', userPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(resolveAllowedAddresses('localhost', userPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    expect((await resolveAllowedAddresses('localhost', trustedPolicy)).length).toBeGreaterThan(0);
  });

  it('honors allowIpLiteral when resolving addresses', async () => {
    await expect(resolveAllowedAddresses('93.184.216.34', userPolicy))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    expect(await resolveAllowedAddresses('93.184.216.34', trustedPolicy)).toEqual(['93.184.216.34']);
  });
});

describe('AI settings service', () => {
  it('stores encrypted entries and never returns the API key', async () => {
    const { repository, rows } = createRepository();
    const { service, tick } = createService(repository);
    expect(await service.get(alice)).toEqual({ entries: [], updatedAt: null });

    tick(2_000);
    const saved = await service.update(alice, [{
      baseUrl: 'https://api.example.com/v1/', model: 'model-a', apiKey: key,
    }]);
    expect(saved).toEqual({
      entries: [{ id: 'entry-1', baseUrl: 'https://api.example.com/v1', model: 'model-a', hasKey: true }],
      updatedAt: 2_000,
    });
    expect(await service.get(alice)).toEqual(saved);

    const stored = rows.get(alice)!;
    expect(stored.payload).not.toContain(key);
    expect(stored.payload).not.toContain('api.example.com');
    expect(await service.credentials(alice)).toEqual([{
      id: 'entry-1', baseUrl: 'https://api.example.com/v1', model: 'model-a', apiKey: key,
    }]);
  });

  it('keeps the old key only while the base URL is unchanged and invalidates it when the base URL changes', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [{ id: 'one', baseUrl: 'https://a.example/v1', model: 'a', apiKey: 'first-key' }]);

    await service.update(alice, [{ id: 'one', baseUrl: 'https://a.example/v1/', model: 'b', apiKey: '' }]);
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', baseUrl: 'https://a.example/v1', model: 'b', apiKey: 'first-key',
    }]);

    // 更换 baseUrl 后旧 key 自动失效，条目保留但等待重新填写。
    const invalidated = await service.update(alice, [{
      id: 'one', baseUrl: 'https://b.example/v1', model: 'b',
    }]);
    expect(invalidated.entries).toEqual([{
      id: 'one', baseUrl: 'https://b.example/v1', model: 'b', hasKey: false,
    }]);
    expect(await service.credentials(alice)).toEqual([{
      id: 'one', baseUrl: 'https://b.example/v1', model: 'b', apiKey: '',
    }]);

    await service.update(alice, [{ id: 'one', baseUrl: 'https://b.example/v1', model: 'b', apiKey: 'second-key' }]);
    expect((await service.credentials(alice))[0]?.apiKey).toBe('second-key');
  });

  it('rejects base URLs that only exceed the limit after normalization, without persisting', async () => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    await expect(service.update(alice, [{
      baseUrl: `https://a.example/${'例'.repeat(700)}`, model: 'm', apiKey: 'k',
    }])).rejects.toMatchObject({ code: 'invalid-ai-settings' });
    expect(rows.size).toBe(0);
  });

  it('requires a key for new entries and rejects duplicate ids', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await expect(service.update(alice, [{
      id: 'missing', baseUrl: 'https://a.example/v1', model: 'a',
    }])).rejects.toMatchObject({ code: 'invalid-ai-settings' });

    await expect(service.update(alice, [
      { id: 'same', baseUrl: 'https://a.example/v1', model: 'a', apiKey: 'k' },
      { id: 'same', baseUrl: 'https://b.example/v1', model: 'b', apiKey: 'k' },
    ])).rejects.toMatchObject({ code: 'invalid-ai-settings' });
  });

  it('enforces entry count and validates base URL, model and key shapes', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    const entry = (index: number) => ({ id: `e${index}`, baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k' });

    await expect(service.update(alice, Array.from({ length: MAX_AI_MODEL_ENTRIES + 1 }, (_, index) => entry(index))))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    for (const baseUrl of [
      'ftp://a.example/v1', 'https://user:pass@a.example/v1', 'not a url', 'https://a.example/v1?q=1',
      'http://169.254.169.254/latest', 'http://[fe80::1]/v1',
      'https://127.0.0.1:11434/v1', 'https://93.184.216.34/v1',
    ]) {
      await expect(service.update(alice, [{ baseUrl, model: 'm', apiKey: 'k' }]))
        .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    }
    await expect(service.update(alice, [{ baseUrl: 'https://a.example/v1', model: ' ', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    await expect(service.update(alice, [{ baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k'.repeat(513) }]))
      .rejects.toMatchObject({ code: 'invalid-ai-settings' });
  });

  it('only accepts public https domains for account settings', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    for (const baseUrl of [
      'http://127.0.0.1:11434/v1', 'https://127.0.0.1:11434/v1', 'https://93.184.216.34/v1',
      'https://10.0.0.5/v1', 'https://[::1]:11434/v1', 'http://api.example.com/v1',
    ]) {
      await expect(service.update(alice, [{ baseUrl, model: 'm', apiKey: 'k' }]))
        .rejects.toMatchObject({ code: 'invalid-ai-settings' });
    }

    const saved = await service.update(alice, [{ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k' }]);
    expect(saved.entries).toHaveLength(1);
    expect(saved.entries[0]).toMatchObject({
      baseUrl: 'https://api.example.com/v1', model: 'm', hasKey: true,
    });
  });

  it('rechecks stored entries against the current policy', async () => {
    const { repository } = createRepository();
    const { service } = createService(repository);
    await repository.upsert({
      accountId: alice,
      payload: cipher.encrypt(alice, JSON.stringify([{
        id: 'legacy', baseUrl: 'https://169.254.169.254/latest', model: 'm', apiKey: 'k',
      }])),
      updatedAt: 1,
    });

    await expect(service.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
  });

  it('rejects stored payloads that violate the same entry rules as user input', async () => {
    const entries = (override: Record<string, unknown>) => [{
      id: 'one', baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k', ...override,
    }];
    for (const stored of [
      [],
      [...entries({}), ...entries({})],
      entries({ model: 'x'.repeat(101) }),
      entries({ model: 'a\u0000b' }),
      entries({ apiKey: 'k\u202e' }),
      entries({ baseUrl: 'https://93.184.216.34/v1' }),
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
    await service.update(alice, [{ baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k' }]);

    const disabled = createService(repository, false).service;
    await expect(disabled.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unavailable' });
    await expect(disabled.update(alice, [{ baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k' }]))
      .rejects.toMatchObject({ code: 'ai-settings-unavailable' });
    // 删除无需解密：主密钥缺失时仍允许清空配置，避免用户被锁死。
    await expect(disabled.clear(alice)).resolves.toBeUndefined();
    expect(await service.get(alice)).toEqual({ entries: [], updatedAt: null });
  });

  it('surfaces corrupted stored payloads as unreadable instead of silently resetting', async () => {
    const { repository, rows } = createRepository();
    const { service } = createService(repository);
    await service.update(alice, [{ baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'k' }]);
    const record = rows.get(alice)!;
    rows.set(alice, { ...record, payload: cipher.encrypt(alice, '{not json') });
    await expect(service.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
  });

  it('reports old-key records as unreadable and overwrites them when every entry supplies a key', async () => {
    const { repository } = createRepository();
    await createService(repository).service.update(alice, [{
      id: 'one', baseUrl: 'https://a.example/v1', model: 'a', apiKey: 'old-key',
    }]);

    // 模拟主密钥轮换：同一份存储改用新密钥解密。
    const rotated = createService(repository, true, createCredentialCipher(Buffer.alloc(32, 10))).service;
    await expect(rotated.get(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
    await expect(rotated.credentials(alice)).rejects.toMatchObject({ code: 'ai-settings-unreadable' });
    // 省略 key 需要旧记录，无法安全沿用。
    await expect(rotated.update(alice, [{ id: 'one', baseUrl: 'https://a.example/v1', model: 'a' }]))
      .rejects.toMatchObject({ code: 'ai-settings-unreadable' });

    const recovered = await rotated.update(alice, [{
      id: 'one', baseUrl: 'https://b.example/v1', model: 'b', apiKey: 'new-key',
    }]);
    expect(recovered.entries).toEqual([{
      id: 'one', baseUrl: 'https://b.example/v1', model: 'b', hasKey: true,
    }]);
    expect(await rotated.credentials(alice)).toEqual([{
      id: 'one', baseUrl: 'https://b.example/v1', model: 'b', apiKey: 'new-key',
    }]);
  });
});
