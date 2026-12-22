import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createCredentialCipher, createOpenAdmissionPlugin,
  DEFAULT_TRIAL_ACCOUNT_QUOTA, DEFAULT_TRIAL_DAILY_SITE_LIMIT, DEFAULT_TRIAL_MAX_AI_SEATS,
} from '@ticktale/accounts';
import type { AccountId, AiModelCapabilities } from '@ticktale/core';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccountServices } from '../../src/application/accounts/services.js';
import type { AccountServices } from '../../src/application/accounts/services.js';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import type { Logger } from '../../src/infrastructure/logger.js';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

const silentLogger: Logger = { info() {}, warn() {}, error() {} };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

interface ErrorBody { error: { code: string } }

async function login(server: { base: string; captcha: ReturnType<typeof createCaptchaService> }, username = 'traveler') {
  const response = await fetch(`${server.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }),
  });
  expect(response.status).toBe(200);
  const body = await response.json() as { profile: { id: string } };
  return { cookie: response.headers.getSetCookie()[0]!.split(';')[0]!, id: body.profile.id };
}

function request(base: string, cookie: string, method: string, body?: unknown, path = '/api/accounts/me/ai-settings'): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function expectEmptySettings(base: string, cookie: string, explicitMode: 'auto' | 'personal') {
  const response = await request(base, cookie, 'GET');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    entries: [], updatedAt: null,
    trial: {
      enabled: false, available: false, unavailableReason: 'disabled', eligible: true,
      mode: 'personal', explicitMode, modelLabel: null, maxAiSeats: DEFAULT_TRIAL_MAX_AI_SEATS,
      accountQuota: DEFAULT_TRIAL_ACCOUNT_QUOTA, accountUsed: 0, accountRemaining: DEFAULT_TRIAL_ACCOUNT_QUOTA,
      siteDailyLimit: DEFAULT_TRIAL_DAILY_SITE_LIMIT, siteDailyUsed: 0, siteDailyRemaining: DEFAULT_TRIAL_DAILY_SITE_LIMIT,
      nextResetAt: expect.any(Number),
    },
  });
}

async function start(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

interface UpstreamRequest {
  readonly authorization: string;
  readonly body: string;
}

/** 本地 OpenAI 兼容端点：既验证出站请求，也避免测试访问真实第三方服务。 */
async function startUpstream(status: number, body: unknown): Promise<{ base: string; requests: UpstreamRequest[] }> {
  const requests: UpstreamRequest[] = [];
  const server = createServer((req, res) => {
    let payload = '';
    req.on('data', (chunk) => { payload += chunk; });
    req.on('end', () => {
      requests.push({ authorization: req.headers.authorization ?? '', body: payload });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  return { base: await start(server), requests };
}

async function createPreset(
  services: AccountServices,
  name: string,
  baseUrl: string,
  capabilities?: AiModelCapabilities,
) {
  return services.aiPresets.create({ name, baseUrl, ...(capabilities === undefined ? {} : { capabilities }) });
}

function httpServices(options: {
  aiSettingsRepository?: ReturnType<typeof createInMemoryAiSettingsRepository>;
  aiPresetRepository?: ReturnType<typeof createInMemoryAiPresetRepository>;
  aiSettingsCipher?: ReturnType<typeof createCredentialCipher>;
}) {
  return createAccountServices(
    createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    {
      sessionTtlMs: 60_000,
      admissionPlugins: [createOpenAdmissionPlugin()],
      admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(),
      aiSettingsRepository: options.aiSettingsRepository ?? createInMemoryAiSettingsRepository(),
      aiPresetRepository: options.aiPresetRepository ?? createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
      customScriptRepository: createInMemoryCustomScriptRepository(),
      ...(options.aiSettingsCipher ? { aiSettingsCipher: options.aiSettingsCipher } : {}),
    },
  );
}

function createHttpTestServer(services: AccountServices, logger: Logger = silentLogger) {
  const captcha = createCaptchaService();
  return createServer(createHttpHandler({
    storage: 'memory',
    cookieName: 'ticktale_session',
    secureCookies: false,
    corsOrigins: [],
    bodyLimitBytes: 16 * 1024,
    avatarBodyLimitBytes: 3 * 1024 * 1024,
    authRateLimit: { max: 1000, windowMs: 60_000 },
    admissionRateLimit: { max: 1000, windowMs: 60_000 },
    friendsRateLimit: { max: 1000, windowMs: 60_000 },
    adminRateLimit: { max: 1000, windowMs: 60_000 },
    aiSettingsRateLimit: { max: 1000, windowMs: 60_000 },
    recordsRateLimit: { max: 1000, windowMs: 60_000 },
    scriptsRateLimit: { max: 1000, windowMs: 60_000 },
    aiSettingsBodyLimitBytes: 32 * 1024,
    ...services,
    captcha,
    logger,
  }));
}

describe('account AI settings HTTP API', () => {
  it('saves, reads, updates and clears entries that reference administrator presets', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie, id } = await login({ base, captcha: server.captcha });
    const primary = await createPreset(server.services, 'Primary', 'https://api.example.com/v1');
    const backup = await createPreset(server.services, 'Backup', 'https://backup.example.com/v1/');

    await expectEmptySettings(base, cookie, 'auto');

    const put = await request(base, cookie, 'PUT', {
      entries: [
        { id: 'primary', presetId: primary.id, model: 'model-a', apiKey: 'sk-secret-one' },
        { id: 'backup', presetId: backup.id, model: 'model-b', apiKey: 'sk-secret-two' },
      ],
    });
    expect(put.status).toBe(200);
    const savedText = await put.text();
    expect(savedText).not.toContain('sk-secret');
    const saved = JSON.parse(savedText) as { entries: { id: string; presetId: string; baseUrl: string; model: string; hasKey: boolean; available: boolean; thinking: string }[]; updatedAt: number };
    expect(saved.entries).toEqual([
      {
        id: 'primary', presetId: primary.id, baseUrl: 'https://api.example.com/v1', model: 'model-a',
        hasKey: true, available: true, thinking: 'auto',
      },
      {
        id: 'backup', presetId: backup.id, baseUrl: 'https://backup.example.com/v1', model: 'model-b',
        hasKey: true, available: true, thinking: 'auto',
      },
    ]);
    expect(saved.updatedAt).toBeGreaterThan(0);

    // 省略 key 表示沿用；服务端完整凭据仍保留原值。
    const changed = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: primary.id, model: 'model-a-v2', apiKey: '' }],
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      entries: [{
        id: 'primary', presetId: primary.id, baseUrl: 'https://api.example.com/v1', model: 'model-a-v2', hasKey: true, available: true,
      }],
    });
    expect(await server.services.aiSettings.credentials(id as AccountId)).toEqual([{
      id: 'primary',
      presetId: primary.id,
      provider: primary.name,
      baseUrl: 'https://api.example.com/v1',
      model: 'model-a-v2',
      apiKey: 'sk-secret-one',
    }]);

    // 更换预设后旧 key 自动失效，响应只标记 hasKey=false。
    const endpointChanged = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: backup.id, model: 'model-a-v2' }],
    });
    expect(endpointChanged.status).toBe(200);
    expect(await endpointChanged.json()).toMatchObject({
      entries: [{
        id: 'primary', presetId: backup.id, baseUrl: 'https://backup.example.com/v1', model: 'model-a-v2', hasKey: false, available: true,
      }],
    });
    expect(await server.services.aiSettings.credentials(id as AccountId)).toEqual([{
      id: 'primary',
      presetId: backup.id,
      provider: backup.name,
      baseUrl: 'https://backup.example.com/v1',
      model: 'model-a-v2',
      apiKey: '',
    }]);

    const deleted = await request(base, cookie, 'DELETE');
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
    // 清空模型只删除个人凭据，保存时选择的个人模式仍然有效。
    await expectEmptySettings(base, cookie, 'personal');
  });

  it('stores the per-entry thinking mode, inherits it when omitted, and resets only on explicit auto', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie, id } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Primary', 'https://api.example.com/v1');

    const saved = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: preset.id, model: 'model-a', apiKey: 'sk-secret', thinking: 'enabled' }],
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ entries: [{ id: 'primary', thinking: 'enabled' }] });
    expect(await server.services.aiSettings.credentials(id as AccountId)).toMatchObject([{ thinking: 'enabled' }]);

    const kept = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: preset.id, model: 'model-a', apiKey: '' }],
    });
    expect(kept.status).toBe(200);
    expect(await kept.json()).toMatchObject({ entries: [{ id: 'primary', thinking: 'enabled' }] });
    expect(await server.services.aiSettings.credentials(id as AccountId)).toMatchObject([{ thinking: 'enabled' }]);

    const reset = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: preset.id, model: 'model-a', apiKey: '', thinking: 'auto' }],
    });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toMatchObject({ entries: [{ id: 'primary', thinking: 'auto' }] });
    expect((await server.services.aiSettings.credentials(id as AccountId))[0])
      .not.toHaveProperty('thinking');
  });

  it('accepts maximum-size entries within the dedicated body limit', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Primary', 'https://api.example.com/v1');
    const entries = Array.from({ length: 5 }, (_, index) => ({
      id: `entry-${index}`,
      presetId: preset.id,
      model: '模'.repeat(100),
      apiKey: '钥'.repeat(512),
    }));

    const response = await request(base, cookie, 'PUT', { entries });
    expect(response.status).toBe(200);
    expect((await response.json() as { entries: unknown[] }).entries).toHaveLength(5);
  });

  it('refuses arbitrary URLs and unknown or malformed preset references', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Primary', 'https://api.example.com/v1');

    const unknown = await request(base, cookie, 'PUT', {
      entries: [{ presetId: 'missing', model: 'm', apiKey: 'k' }],
    });
    expect(unknown.status).toBe(400);
    expect((await unknown.json() as ErrorBody).error.code).toBe('invalid-ai-settings');

    const malformed = await request(base, cookie, 'PUT', {
      entries: [{ presetId: 'bad id', model: 'm', apiKey: 'k' }],
    });
    expect(malformed.status).toBe(400);
    expect((await malformed.json() as ErrorBody).error.code).toBe('invalid-request');

    const extra = await request(base, cookie, 'PUT', {
      entries: [{ presetId: preset.id, model: 'm', apiKey: 'k', extra: true }],
    });
    expect(extra.status).toBe(400);

    // 地址不能再随请求提交，即使 schema 合法也会因 strictObject 被拒绝。
    const directUrl = await request(base, cookie, 'PUT', {
      entries: [{ presetId: preset.id, baseUrl: 'https://evil.example/v1', model: 'm', apiKey: 'k' }],
    });
    expect(directUrl.status).toBe(400);

    const missingKey = await request(base, cookie, 'PUT', {
      entries: [{ id: 'brand-new', presetId: preset.id, model: 'm' }],
    });
    expect(missingKey.status).toBe(400);
    expect((await missingKey.json() as ErrorBody).error.code).toBe('invalid-ai-settings');
    await expectEmptySettings(base, cookie, 'auto');
  });

  it('requires an active session', async () => {
    const server = await createTestServer();
    const base = await start(server);

    expect((await request(base, '', 'GET')).status).toBe(401);
    expect((await fetch(`${base}/api/accounts/me/ai-settings`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}',
    })).status).toBe(401);
    expect((await fetch(`${base}/api/accounts/me/ai-settings/test`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    })).status).toBe(401);
  });

  it('returns 503 when no credential key is configured without logging an error', async () => {
    const loggedErrors: string[] = [];
    const logger: Logger = { info() {}, warn() {}, error(message) { loggedErrors.push(message); } };
    const services = httpServices({});
    await services.accounts.register({
      username: 'nokey', email: 'nokey@qq.com', displayName: 'NoKey', password: PASSWORD,
      admission: { pluginId: 'open', credentials: {} },
    });
    const grant = await services.accounts.login({ username: 'nokey', password: PASSWORD });
    const server = createHttpTestServer(services, logger);
    const base = await start(server);
    const cookie = `ticktale_session=${grant.token}`;

    const response = await request(base, cookie, 'GET');
    expect(response.status).toBe(503);
    expect((await response.json() as ErrorBody).error.code).toBe('ai-settings-unavailable');

    // 删除不需要解密：缺少主密钥时也应允许清空，否则用户无法自行恢复。
    const deleted = await request(base, cookie, 'DELETE');
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
    expect(loggedErrors).toEqual([]);
  });

  it('returns 409 for records encrypted with a stale key and accepts a full replacement', async () => {
    const repository = createInMemoryAiSettingsRepository();
    const presets = createInMemoryAiPresetRepository();
    await presets.insert({
      id: 'primary', name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
      createdAt: 1, updatedAt: 1, disabledAt: null,
    });
    const services = httpServices({
      aiSettingsRepository: repository,
      aiPresetRepository: presets,
      aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 8)),
    });
    await services.accounts.register({
      username: 'stale', email: 'stale@qq.com', displayName: 'Stale', password: PASSWORD,
      admission: { pluginId: 'open', credentials: {} },
    });
    const grant = await services.accounts.login({ username: 'stale', password: PASSWORD });
    const accountId = grant.profile.id as AccountId;
    await repository.upsert({
      accountId,
      payload: createCredentialCipher(Buffer.alloc(32, 7)).encrypt(accountId, JSON.stringify([{
        id: 'primary', presetId: 'primary', presetRevision: 1, model: 'model-a', apiKey: 'sk-old',
      }])),
      updatedAt: 1,
    });
    const server = createHttpTestServer(services);
    const base = await start(server);
    const cookie = `ticktale_session=${grant.token}`;

    const stale = await request(base, cookie, 'GET');
    expect(stale.status).toBe(409);
    expect((await stale.json() as { error: { code: string; message: string } })).toEqual({
      error: { code: 'ai-settings-unreadable', message: 'AI 配置已失效，请重新填写或清空' },
    });

    // 省略 key 无法沿用旧记录，仍返回稳定错误。
    const partial = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: 'primary', model: 'model-a' }],
    });
    expect(partial.status).toBe(409);
    expect((await partial.json() as ErrorBody).error.code).toBe('ai-settings-unreadable');

    const replaced = await request(base, cookie, 'PUT', {
      entries: [{
        id: 'primary', presetId: 'primary', model: 'model-b', apiKey: 'sk-new',
      }],
    });
    expect(replaced.status).toBe(200);
    expect(await replaced.json()).toMatchObject({
      entries: [{ id: 'primary', presetId: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-b', hasKey: true, available: true }],
    });
    expect(await (await request(base, cookie, 'GET')).json()).toMatchObject({
      entries: [{ id: 'primary', presetId: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-b', hasKey: true, available: true }],
    });
  });

  it('tests a saved entry with its stored key without echoing it', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Local', `${upstream.base}/v1/chat/completions`);
    await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: preset.id, model: 'model-a', apiKey: 'sk-saved' }],
    });

    const response = await request(base, cookie, 'POST', {
      id: 'primary', presetId: preset.id, model: 'model-a', apiKey: '',
    }, '/api/accounts/me/ai-settings/test');
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true });
    expect(text).not.toContain('sk-saved');
    expect(upstream.requests).toHaveLength(1);
    expect(upstream.requests[0]!.authorization).toBe('Bearer sk-saved');
    expect(JSON.parse(upstream.requests[0]!.body)).toMatchObject({ model: 'model-a', max_tokens: 256 });
  });

  it('round-trips generation controls and uses saved, overridden, and reset caps in connection tests', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Local', `${upstream.base}/v1/chat/completions`);
    const saved = await request(base, cookie, 'PUT', { entries: [{ id: 'primary', presetId: preset.id,
      model: 'model-a', apiKey: 'sk-saved', reasoningEffort: 'low', maxTokens: 1200 }] });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ entries: [{ reasoningEffort: 'low', maxTokens: 1200 }] });
    for (const controls of [{}, { maxTokens: 800 }, { maxTokens: null, reasoningEffort: 'auto' }]) {
      const response = await request(base, cookie, 'POST', {
        id: 'primary', presetId: preset.id, model: 'model-a', ...controls,
      }, '/api/accounts/me/ai-settings/test');
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ ok: true });
    }
    expect(upstream.requests.map(row => JSON.parse(row.body).max_tokens)).toEqual([1200, 800, 256]);
    for (const row of upstream.requests) expect(JSON.parse(row.body)).not.toHaveProperty('reasoning_effort');
    const stored = await request(base, cookie, 'GET');
    expect(await stored.json()).toMatchObject({ entries: [{ reasoningEffort: 'low', maxTokens: 1200 }] });
  });

  it('inherits omitted controls by entry id across a preset change while using only the new key', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const first = await createPreset(server.services, 'First', `${upstream.base}/first/chat/completions`);
    const next = await createPreset(server.services, 'Next', `${upstream.base}/next/chat/completions`);
    await request(base, cookie, 'PUT', { entries: [{ id: 'primary', presetId: first.id, model: 'm',
      apiKey: 'sk-old', reasoningEffort: 'low', maxTokens: 1300 }] });
    const response = await request(base, cookie, 'POST', { id: 'primary', presetId: next.id, model: 'm', apiKey: 'sk-new' },
      '/api/accounts/me/ai-settings/test');
    expect(response.status).toBe(200);
    expect(upstream.requests).toHaveLength(1);
    expect(upstream.requests[0]!.authorization).toBe('Bearer sk-new');
    expect(JSON.parse(upstream.requests[0]!.body)).toHaveProperty('max_tokens', 1300);
    const missingKey = await request(base, cookie, 'POST', { id: 'primary', presetId: next.id, model: 'm' },
      '/api/accounts/me/ai-settings/test');
    expect(missingKey.status).toBe(400);
    expect(upstream.requests).toHaveLength(1);
  });

  it('forwards the thinking choice to the connection test and raises the output budget', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Local', `${upstream.base}/v1/chat/completions`, { thinking: true, reasoningEfforts: [] });

    const response = await request(base, cookie, 'POST', {
      presetId: preset.id, model: 'model-b', apiKey: 'sk-draft', thinking: 'enabled',
    }, '/api/accounts/me/ai-settings/test');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(JSON.parse(upstream.requests[0]!.body)).toMatchObject({
      model: 'model-b', thinking: { type: 'enabled' }, max_tokens: 4096,
    });
  });

  it('tests a saved entry with its stored thinking mode unless the caller overrides it', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Local', `${upstream.base}/v1/chat/completions`, { thinking: true, reasoningEfforts: [] });
    await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', presetId: preset.id, model: 'model-a', apiKey: 'sk-saved', thinking: 'enabled' }],
    });

    const inherited = await request(base, cookie, 'POST', {
      id: 'primary', presetId: preset.id, model: 'model-a', apiKey: '',
    }, '/api/accounts/me/ai-settings/test');
    expect(inherited.status).toBe(200);
    expect(JSON.parse(upstream.requests[0]!.body)).toMatchObject({
      thinking: { type: 'enabled' }, max_tokens: 4096,
    });

    const overridden = await request(base, cookie, 'POST', {
      id: 'primary', presetId: preset.id, model: 'model-a', apiKey: '', thinking: 'auto',
    }, '/api/accounts/me/ai-settings/test');
    expect(overridden.status).toBe(200);
    expect(JSON.parse(upstream.requests[1]!.body)).toHaveProperty('thinking', { type: 'disabled' });
    expect(JSON.parse(upstream.requests[1]!.body)).toMatchObject({ max_tokens: 256 });
  });

  it('uses live administrator capabilities for custom models in public presets, credentials, and connection tests', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie, id } = await login({ base, captcha: server.captcha });
    await server.services.administration.setRoleByUsername('traveler', 'admin');
    const capabilities = { thinking: true, reasoningEfforts: ['low', 'high'], maxOutputTokens: 1500 };
    const created = await fetch(`${base}/api/admin/ai-presets`, { method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Custom proxy', baseUrl: `${upstream.base}/chat/completions`, capabilities }) });
    expect(created.status).toBe(201);
    const { preset } = await created.json() as { preset: { id: string; revision: number } };
    const visible = await fetch(`${base}/api/ai-presets`, { headers: { cookie } });
    expect(await visible.json()).toMatchObject({ presets: [{ id: preset.id, capabilities }] });
    await request(base, cookie, 'PUT', { entries: [{ id: 'one', presetId: preset.id, model: 'arbitrary-alias', apiKey: 'sk-local', reasoningEffort: 'low' }] });
    expect((await server.services.aiSettings.credentials(id as AccountId))[0]).toMatchObject({ capabilities, apiKey: 'sk-local' });
    const test = await request(base, cookie, 'POST', { id: 'one', presetId: preset.id, model: 'arbitrary-alias' }, '/api/accounts/me/ai-settings/test');
    expect(test.status).toBe(200);
    expect(JSON.parse(upstream.requests[0]!.body)).toMatchObject({ thinking: { type: 'enabled' }, reasoning_effort: 'low', max_tokens: 1500 });
    const patched = await fetch(`${base}/api/admin/ai-presets/${preset.id}`, { method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ capabilities: { thinking: false, reasoningEfforts: [], maxOutputTokens: 500 } }) });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ preset: { revision: preset.revision } });
    const retest = await request(base, cookie, 'POST', { id: 'one', presetId: preset.id, model: 'arbitrary-alias' }, '/api/accounts/me/ai-settings/test');
    expect(retest.status).toBe(200);
    const revokedBody = JSON.parse(upstream.requests[1]!.body);
    expect(revokedBody).not.toHaveProperty('thinking');
    expect(revokedBody).not.toHaveProperty('reasoning_effort');
    expect((await server.services.aiSettings.credentials(id as AccountId))[0]?.apiKey).toBe('sk-local');
  });

  it('tests an unsaved draft with its new key and leaves settings untouched', async () => {
    const upstream = await startUpstream(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Local', `${upstream.base}/v1/chat/completions`);

    const response = await request(base, cookie, 'POST', {
      presetId: preset.id, model: 'model-b', apiKey: 'sk-draft',
    }, '/api/accounts/me/ai-settings/test');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(upstream.requests[0]!.authorization).toBe('Bearer sk-draft');
    await expectEmptySettings(base, cookie, 'auto');
  });

  it('reports upstream failures without leaking the response body', async () => {
    const upstream = await startUpstream(401, { error: { message: 'upstream-secret-detail' } });
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Local', `${upstream.base}/v1/chat/completions`);

    const response = await request(base, cookie, 'POST', {
      presetId: preset.id, model: 'model-b', apiKey: 'sk-draft',
    }, '/api/accounts/me/ai-settings/test');
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ ok: false, reason: 'http', status: 401 });
    expect(text).not.toContain('upstream-secret-detail');
  });

  it('refuses to test without a key or with an unavailable preset', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const preset = await createPreset(server.services, 'Primary', 'https://api.example.com/v1');

    const missingKey = await request(base, cookie, 'POST', {
      presetId: preset.id, model: 'model-a',
    }, '/api/accounts/me/ai-settings/test');
    expect(missingKey.status).toBe(400);
    expect((await missingKey.json() as ErrorBody).error.code).toBe('invalid-ai-settings');

    const missingPreset = await request(base, cookie, 'POST', {
      presetId: 'missing', model: 'model-a', apiKey: 'sk-draft',
    }, '/api/accounts/me/ai-settings/test');
    expect(missingPreset.status).toBe(400);
    expect((await missingPreset.json() as ErrorBody).error.code).toBe('invalid-ai-settings');
  });
});
