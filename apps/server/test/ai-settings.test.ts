import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCredentialCipher } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import {
  createInMemoryAccountRepository, createInMemoryAiSettingsRepository, createInMemoryFriendRepository,
  createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccountServices } from '../src/composition/services.js';
import { createCaptchaService } from '../src/captcha/captcha-service.js';
import { createHttpHandler } from '../src/http/index.js';
import type { Logger } from '../src/logger.js';
import { captchaInput, createTestServer, PASSWORD } from './server-fixture.js';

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

function request(base: string, cookie: string, method: string, body?: unknown): Promise<Response> {
  return fetch(`${base}/api/accounts/me/ai-settings`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function start(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('account AI settings HTTP API', () => {
  it('saves, reads, updates and clears redacted model entries', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie, id } = await login({ base, captcha: server.captcha });

    const empty = await request(base, cookie, 'GET');
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ entries: [], updatedAt: null });

    const put = await request(base, cookie, 'PUT', {
      entries: [
        { id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a', apiKey: 'sk-secret-one' },
        { id: 'backup', baseUrl: 'https://backup.example.com/v1/', model: 'model-b', apiKey: 'sk-secret-two' },
      ],
    });
    expect(put.status).toBe(200);
    const savedText = await put.text();
    expect(savedText).not.toContain('sk-secret');
    const saved = JSON.parse(savedText) as { entries: { id: string; baseUrl: string; model: string; hasKey: boolean }[]; updatedAt: number };
    expect(saved.entries).toEqual([
      { id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a', hasKey: true },
      { id: 'backup', baseUrl: 'https://backup.example.com/v1', model: 'model-b', hasKey: true },
    ]);
    expect(saved.updatedAt).toBeGreaterThan(0);

    // 省略 key 表示沿用；服务端完整凭据仍保留原值。
    const changed = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a-v2', apiKey: '' }],
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      entries: [{ id: 'primary', model: 'model-a-v2', hasKey: true }],
    });
    expect(await server.services.aiSettings.credentials(id as AccountId)).toEqual([{
      id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a-v2', apiKey: 'sk-secret-one',
    }]);

    // 更换 baseUrl 后旧 key 自动失效，响应只标记 hasKey=false。
    const endpointChanged = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', baseUrl: 'https://other.example.com/v1', model: 'model-a-v2' }],
    });
    expect(endpointChanged.status).toBe(200);
    expect(await endpointChanged.json()).toMatchObject({
      entries: [{ id: 'primary', baseUrl: 'https://other.example.com/v1', model: 'model-a-v2', hasKey: false }],
    });
    expect(await server.services.aiSettings.credentials(id as AccountId)).toEqual([{
      id: 'primary', baseUrl: 'https://other.example.com/v1', model: 'model-a-v2', apiKey: '',
    }]);

    const deleted = await request(base, cookie, 'DELETE');
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
    expect(await (await request(base, cookie, 'GET')).json()).toEqual({ entries: [], updatedAt: null });
  });

  it('accepts schema-valid bodies larger than the generic JSON limit', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });
    const entries = Array.from({ length: 5 }, (_, index) => ({
      id: `entry-${index}`,
      baseUrl: `https://a.example/${'a'.repeat(2028)}`,
      model: '模'.repeat(100),
      apiKey: '钥'.repeat(512),
    }));
    expect(Buffer.byteLength(JSON.stringify({ entries }))).toBeGreaterThan(16 * 1024);

    const response = await request(base, cookie, 'PUT', { entries });
    expect(response.status).toBe(200);
    expect((await response.json() as { entries: unknown[] }).entries).toHaveLength(5);
  });

  it('rejects invalid bodies and new entries without a key', async () => {
    const server = await createTestServer();
    const base = await start(server);
    const { cookie } = await login({ base, captcha: server.captcha });

    const badUrl = await request(base, cookie, 'PUT', {
      entries: [{ baseUrl: 'ftp://api.example.com/v1', model: 'm', apiKey: 'k' }],
    });
    expect(badUrl.status).toBe(400);
    expect((await badUrl.json() as ErrorBody).error.code).toBe('invalid-request');

    const metadata = await request(base, cookie, 'PUT', {
      entries: [{ baseUrl: 'https://metadata.google.internal./latest', model: 'm', apiKey: 'k' }],
    });
    expect(metadata.status).toBe(400);
    expect((await metadata.json() as ErrorBody).error.code).toBe('invalid-ai-settings');

    const extra = await request(base, cookie, 'PUT', {
      entries: [{ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'k', extra: true }],
    });
    expect(extra.status).toBe(400);

    // 输入本身未超 2048，但百分号编码后的地址超出响应 schema 上限，必须在持久化前拒绝。
    const expanded = await request(base, cookie, 'PUT', {
      entries: [{ baseUrl: `https://api.example.com/${'例'.repeat(700)}`, model: 'm', apiKey: 'k' }],
    });
    expect(expanded.status).toBe(400);
    expect((await expanded.json() as ErrorBody).error.code).toBe('invalid-ai-settings');
    expect(await (await request(base, cookie, 'GET')).json()).toEqual({ entries: [], updatedAt: null });

    const missingKey = await request(base, cookie, 'PUT', {
      entries: [{ id: 'brand-new', baseUrl: 'https://api.example.com/v1', model: 'm' }],
    });
    expect(missingKey.status).toBe(400);
    expect((await missingKey.json() as ErrorBody).error.code).toBe('invalid-ai-settings');
  });

  it('requires an active session', async () => {
    const server = await createTestServer();
    const base = await start(server);

    expect((await request(base, '', 'GET')).status).toBe(401);
    expect((await fetch(`${base}/api/accounts/me/ai-settings`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}',
    })).status).toBe(401);
  });

  it('returns 503 when no credential key is configured without logging an error', async () => {
    const loggedErrors: string[] = [];
    const logger: Logger = { info() {}, warn() {}, error(message) { loggedErrors.push(message); } };
    const services = createAccountServices(
      createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(),
      createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
      { sessionTtlMs: 60_000, aiSettingsRepository: createInMemoryAiSettingsRepository() },
    );
    await services.accounts.register({
      username: 'nokey', email: 'nokey@qq.com', displayName: 'NoKey', password: PASSWORD,
    });
    const grant = await services.accounts.login({ username: 'nokey', password: PASSWORD });
    const captcha = createCaptchaService();
    const server = createServer(createHttpHandler({
      registrationMode: 'disabled',
      storage: 'memory',
      cookieName: 'ticktale_session',
      secureCookies: false,
      corsOrigins: [],
      bodyLimitBytes: 16 * 1024,
      avatarBodyLimitBytes: 3 * 1024 * 1024,
      authRateLimit: { max: 1000, windowMs: 60_000 },
      friendsRateLimit: { max: 1000, windowMs: 60_000 },
      adminRateLimit: { max: 1000, windowMs: 60_000 },
      aiSettingsRateLimit: { max: 1000, windowMs: 60_000 },
      aiSettingsBodyLimitBytes: 32 * 1024,
      ...services,
      captcha,
      logger,
    }));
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
    const services = createAccountServices(
      createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(),
      createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
      {
        sessionTtlMs: 60_000,
        aiSettingsRepository: repository,
        aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 8)),
      },
    );
    await services.accounts.register({
      username: 'stale', email: 'stale@qq.com', displayName: 'Stale', password: PASSWORD,
    });
    const grant = await services.accounts.login({ username: 'stale', password: PASSWORD });
    const accountId = grant.profile.id as AccountId;
    await repository.upsert({
      accountId,
      payload: createCredentialCipher(Buffer.alloc(32, 7)).encrypt(accountId, JSON.stringify([{
        id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a', apiKey: 'sk-old',
      }])),
      updatedAt: 1,
    });
    const captcha = createCaptchaService();
    const server = createServer(createHttpHandler({
      registrationMode: 'disabled',
      storage: 'memory',
      cookieName: 'ticktale_session',
      secureCookies: false,
      corsOrigins: [],
      bodyLimitBytes: 16 * 1024,
      avatarBodyLimitBytes: 3 * 1024 * 1024,
      authRateLimit: { max: 1000, windowMs: 60_000 },
      friendsRateLimit: { max: 1000, windowMs: 60_000 },
      adminRateLimit: { max: 1000, windowMs: 60_000 },
      aiSettingsRateLimit: { max: 1000, windowMs: 60_000 },
      aiSettingsBodyLimitBytes: 32 * 1024,
      ...services,
      captcha,
      logger: silentLogger,
    }));
    const base = await start(server);
    const cookie = `ticktale_session=${grant.token}`;

    const stale = await request(base, cookie, 'GET');
    expect(stale.status).toBe(409);
    expect((await stale.json() as { error: { code: string; message: string } })).toEqual({
      error: { code: 'ai-settings-unreadable', message: 'AI 配置已失效，请重新填写或清空' },
    });

    // 省略 key 无法沿用旧记录，仍返回稳定错误。
    const partial = await request(base, cookie, 'PUT', {
      entries: [{ id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-a' }],
    });
    expect(partial.status).toBe(409);
    expect((await partial.json() as ErrorBody).error.code).toBe('ai-settings-unreadable');

    const replaced = await request(base, cookie, 'PUT', {
      entries: [{
        id: 'primary', baseUrl: 'https://api.example.com/v1', model: 'model-b', apiKey: 'sk-new',
      }],
    });
    expect(replaced.status).toBe(200);
    expect(await replaced.json()).toMatchObject({
      entries: [{ id: 'primary', model: 'model-b', hasKey: true }],
    });
    expect(await (await request(base, cookie, 'GET')).json()).toMatchObject({
      entries: [{ id: 'primary', model: 'model-b', hasKey: true }],
    });
  });
});
