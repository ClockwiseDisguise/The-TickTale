import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { createServer } from 'node:http';
import type { AccountId } from '@ticktale/core';
import { createOpenAdmissionPlugin } from '@ticktale/accounts';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryFriendRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import type { HttpConfig } from '../../src/interfaces/http/dependencies.js';

export function createAccountHttpTestKit() {
  const running: { close(): Promise<void> }[] = [];

  async function startServer(overrides: Partial<HttpConfig> = {}) {
    const now = () => 1_000_000;
    const repository = createInMemoryAccountRepository();
    for (const role of ['admin', 'user'] as const) {
      await repository.insert({
        id: `${role}-1` as AccountId, username: role, email: `${role}@qq.com`,
        displayName: role, avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, recordsVisibility: 'public', tutorialSeen: false,
        passwordHash: 'unused-fixture-hash', status: 'active', role, createdAt: now(), lastActiveAt: null,
      });
    }
    const services = createAccountServices(
      repository, createInMemoryFriendRepository(), createMemoryRecordRepositories(),
      createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), {
        sessionTtlMs: 30 * 86_400_000,
        admissionPlugins: [createOpenAdmissionPlugin()],
        aiSettingsRepository: createInMemoryAiSettingsRepository(),
        aiPresetRepository: createInMemoryAiPresetRepository(),
        avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
        customScriptRepository: createInMemoryCustomScriptRepository(),
        now,
      },
    );
    const captcha = createCaptchaService({ now });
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
      logger: { info() {}, warn() {}, error() {} },
    }));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
    const instance = {
      base: `http://127.0.0.1:${address.port}`, services,
      adminCookie: `ticktale_session=${(await services.sessions.create('admin-1' as AccountId)).token}`,
      userCookie: `ticktale_session=${(await services.sessions.create('user-1' as AccountId)).token}`,
      async close() {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      },
    };
    running.push(instance);
    return instance;
  }

  type TestServer = Awaited<ReturnType<typeof startServer>>;

  function request(server: TestServer, path: string, options: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    return fetch(`${server.base}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  }

  async function closeServers() {
    await Promise.all(running.splice(0).map(server => server.close()));
  }

  return { startServer, request, closeServers };
}
