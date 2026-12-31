import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { createServer } from 'node:http';
import type { AccountId } from '@ticktale/core';
import {
  createInvitationCodeService, createOpenAdmissionPlugin,
  type AdmissionPlugin, type AdmissionPluginStateRepository, type InvitationCodeService,
} from '@ticktale/accounts';
import {
  createInMemoryAccountRepository, createInMemoryAdmissionPluginStateRepository, createInMemoryAiPresetRepository,
  createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryFriendRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import type { CaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import type { HttpConfig } from '../../src/interfaces/http/dependencies.js';

export interface AccountHttpTestKitOptions {
  readonly now?: () => number;
  /**
   * 覆盖默认白名单（仅 open）。回调拿到与 AccountServices 共用的邀请码服务实例，
   * 邀请码插件的消耗与回滚才会落在同一份仓库视图上。
   */
  readonly admissionPlugins?: (deps: { invitationCodes: InvitationCodeService; subjects: ReturnType<typeof createInMemoryAccountRepository>['subjects'] }) => readonly AdmissionPlugin[];
  /** 注入会抛错的状态仓库，用来验证「读失败按 500 处理且不回退为全部启用」。 */
  readonly admissionPluginStateRepository?: AdmissionPluginStateRepository;
}

export function createAccountHttpTestKit() {
  const running: { close(): Promise<void> }[] = [];

  async function startServer(overrides: Partial<HttpConfig> = {}, options: AccountHttpTestKitOptions = {}) {
    const now = options.now ?? (() => 1_000_000);
    const repository = createInMemoryAccountRepository();
    for (const role of ['admin', 'user'] as const) {
      await repository.insert({
        id: `${role}-1` as AccountId, username: role, email: `${role}@qq.com`,
        displayName: role, avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', tutorialSeen: false,
        sessionEpoch: 0, browserEpoch: 0, browserId: null, passwordHash: 'unused-fixture-hash', status: 'active', role, createdAt: now(), lastActiveAt: null,
      });
    }
    const invitationCodeRepository = createInMemoryInvitationCodeRepository();
    const invitationCodes = createInvitationCodeService({ repository: invitationCodeRepository, now });
    const admissionPlugins = (options.admissionPlugins ?? (() => [createOpenAdmissionPlugin()]))({ invitationCodes, subjects: repository.subjects });
    const services = createAccountServices(
      repository, createInMemoryFriendRepository(repository), createMemoryRecordRepositories(),
      invitationCodeRepository, createInMemorySessionStore(), {
        sessionTtlMs: 30 * 86_400_000,
        admissionPlugins,
        admissionPluginStateRepository: options.admissionPluginStateRepository ?? createInMemoryAdmissionPluginStateRepository(),
        invitationCodes,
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
      ...overrides, ...services, captcha, now: options.now,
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
      base: `http://127.0.0.1:${address.port}`, services, captcha,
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

/** 注册路由的验证码答案只在服务端可见；用例统一从这里签发，便于验证「挑战未被消耗」。 */
export function solvedCaptcha(captcha: CaptchaService): { captchaId: string; captcha: string } {
  const issued = captcha.issue();
  return { captchaId: issued.id, captcha: issued.code };
}
