import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { createServer } from 'node:http';
import type { AccountId } from '@ticktale/core';
import {
  createInvitationCodeAdmissionPlugin, createInvitationCodeService, createOpenAdmissionPlugin,
  type AdmissionPlugin,
} from '@ticktale/accounts';
import type { InvitationCodeListResponse } from '@ticktale/protocol';
import { createInMemoryAdmissionPluginStateRepository, createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository, createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryCustomScriptRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore } from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import type { HttpConfig } from '../../src/interfaces/http/dependencies.js';

const PASSWORD = 'CorrectHorseBatteryStaple1';
const ADMIN_PATH = '/api/admin/registration-invitations';
const INSPECT_PATH = '/api/auth/registration-invitations/inspect';

type TestServer = Awaited<ReturnType<typeof startServer>>;

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function startServer(overrides: Partial<HttpConfig> = {}, admissionPluginIds: readonly string[] = ['invitation-code']) {
  let time = 1_000_000;
  const now = () => time;
  const repository = createInMemoryAccountRepository();
  for (const role of ['admin', 'user'] as const) {
    await repository.insert({
      id: `${role}-1` as AccountId, username: role, email: `${role}@qq.com`,
      displayName: role, avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', tutorialSeen: false,
      sessionEpoch: 0, browserEpoch: 0, browserId: null, passwordHash: 'unused-fixture-hash', status: 'active', role, createdAt: now(), lastActiveAt: null,
    });
  }
  const invitationCodeRepository = createInMemoryInvitationCodeRepository();
  // 插件与 AccountServices 共用同一邀请码服务实例，否则消耗/回滚会落在不同实例上。
  const invitationCodes = createInvitationCodeService({ repository: invitationCodeRepository, now });
  const assembled: readonly AdmissionPlugin[] = [
    createInvitationCodeAdmissionPlugin({ invitationCodes }),
    createOpenAdmissionPlugin(),
  ];
  const services = createAccountServices(
    repository, createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    invitationCodeRepository, createInMemorySessionStore(), {
      sessionTtlMs: 30 * 86_400_000,
      admissionPlugins: assembled.filter((plugin) => admissionPluginIds.includes(plugin.descriptor.id)),
      admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(),
      invitationCodes,
      aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
      customScriptRepository: createInMemoryCustomScriptRepository(),
      now,
    },
  );
  const captcha = createCaptchaService({ now });
  const logs: string[] = [];
  const server = createServer(createHttpHandler({
    storage: 'memory', cookieName: 'ticktale_session',
    secureCookies: false, corsOrigins: [], bodyLimitBytes: 16 * 1024,
    avatarBodyLimitBytes: 3 * 1024 * 1024,
    authRateLimit: { max: 1_000, windowMs: 60_000 },
    admissionRateLimit: { max: 1_000, windowMs: 60_000 },
    friendsRateLimit: { max: 1_000, windowMs: 60_000 },
    adminRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsRateLimit: { max: 1_000, windowMs: 60_000 },
    recordsRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsBodyLimitBytes: 32 * 1024,
    ...overrides, ...services, captcha,
    scriptsRateLimit: overrides.scriptsRateLimit ?? { max: 1_000, windowMs: 60_000 },
    logger: {
      info(message) { logs.push(message); },
      warn(message) { logs.push(message); },
      error(message, error) { logs.push(`${message} ${String(error)}`); },
    },
  }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  const instance = {
    base: `http://127.0.0.1:${address.port}`, captcha, services, logs,
    adminCookie: `ticktale_session=${(await services.sessions.create('admin-1' as AccountId)).token}`,
    userCookie: `ticktale_session=${(await services.sessions.create('user-1' as AccountId)).token}`,
    advance(milliseconds: number) { time += milliseconds; },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
  running.push(instance);
  return instance;
}

function request(server: TestServer, path: string, options: { method?: string; cookie?: string; body?: unknown } = {}) {
  return fetch(`${server.base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

function registrationBody(server: TestServer, username: string) {
  const challenge = server.captcha.issue();
  return { username, email: username + '@qq.com', displayName: username, password: PASSWORD, captchaId: challenge.id, captcha: challenge.code };
}

describe('invitation code HTTP API', () => {
  it('does not expose obsolete token management or inspection routes', async () => {
    const server = await startServer();
    for (const [method, path] of [['GET', ADMIN_PATH], ['POST', ADMIN_PATH], ['DELETE', ADMIN_PATH + '/missing'], ['POST', INSPECT_PATH]]) {
      for (const cookie of [undefined, server.userCookie, server.adminCookie]) {
        const response = await request(server, path!, { method, cookie, body: method === 'POST' ? {} : undefined });
        expect(response.status).toBe(404);
      }
    }
  });

  it.each(['open', 'invitation-code', ''] as const)('rejects obsolete token payloads under plugin whitelist %j without consuming captcha or codes', async pluginId => {
    const server = await startServer({}, pluginId ? [pluginId] : []);
    const code = await server.services.invitationCodes.create({ kind: 'usage', maxUses: 1 }, 'admin-1' as AccountId);
    for (const input of [{ invitationToken: 'A'.repeat(43) }, { invitationToken: 'A'.repeat(43), invitationCode: code.code }]) {
      const body = { ...registrationBody(server, 'tokenuser'), ...input };
      const response = await request(server, '/api/auth/register', { method: 'POST', body });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'invalid-request' } });
      expect(() => server.captcha.consume(body.captchaId, body.captcha)).not.toThrow();
    }
    expect((await server.services.invitationCodes.list()).invitations[0]?.usedCount).toBe(0);
    expect(await server.services.accounts.getPublicProfileByUsername('tokenuser')).toBeUndefined();
  });

  it.each(['usage', 'time', 'permanent'] as const)('registers with a %s code while public registration is closed', async kind => {
    const server = await startServer();
    const input = kind === 'usage' ? { kind, maxUses: 2 } : kind === 'time' ? { kind, expiresAt: 2_000_000 } : { kind };
    const invitation = await server.services.invitationCodes.create(input, 'admin-1' as AccountId);
    expect(invitation.code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    const response = await request(server, '/api/auth/register', { method: 'POST', body: {
      ...registrationBody(server, 'codeguest'),
      admission: { pluginId: 'invitation-code', credentials: { code: invitation.code } },
    } });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ username: 'codeguest', role: 'user' });
    expect((await server.services.invitationCodes.list()).invitations[0]?.usedCount).toBe(1);
    const listing = await request(server, '/api/admin/invitations', { cookie: server.adminCookie });
    const page = await listing.json() as InvitationCodeListResponse;
    expect(page.invitations[0]?.createdByProfile).toEqual({ username: 'admin', displayName: 'admin' });
  });

  it('requires administrator privileges to generate codes', async () => {
    const server = await startServer();
    for (const [cookie, status] of [[undefined, 401], [server.userCookie, 403], [server.adminCookie, 201]] as const) {
      expect((await request(server, '/api/admin/invitations', { method: 'POST', cookie, body: { kind: 'permanent' } })).status).toBe(status);
    }
  });

  it('preserves closed registration and leaves the captcha available without a code', async () => {
    const server = await startServer({}, []);
    const body = registrationBody(server, 'uninvited');
    const response = await request(server, '/api/auth/register', { method: 'POST', body });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'registration-disabled' } });
    expect(() => server.captcha.consume(body.captchaId, body.captcha)).not.toThrow();
  });
});
