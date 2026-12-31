import { randomUUID } from 'node:crypto';
import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import {
  createCredentialCipher, createInvitationCodeAdmissionPlugin, createInvitationCodeService, createOpenAdmissionPlugin,
  createPasswordHasher, type AdmissionPlugin, type GameStatsRepository,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import {
  createInMemoryAccountRepository, createInMemoryAdmissionPluginStateRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryCustomScriptRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { createServer, type ServerOptions } from '../../src/server.js';

export const PASSWORD = 'CorrectHorseBatteryStaple1';
export const ROOM_KEY = 'Night-26';
let fixturePasswordHash: Promise<string> | undefined;

export async function createTestServer(
  options: ServerOptions = {},
  overrides: {
    readonly gameStatsRepository?: GameStatsRepository;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
) {
  const config = readServerConfig({
    TICKTALE_STORAGE: 'memory', TICKTALE_AUTH_RATE_LIMIT: '1000',
    TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64'),
    TICKTALE_REGISTRATION_PLUGINS: 'open',
    ...overrides.env,
  });
  const accountRepository = createInMemoryAccountRepository();
  const records = createMemoryRecordRepositories(accountRepository);
  const invitationCodeRepository = createInMemoryInvitationCodeRepository();
  // 插件与 AccountServices 必须共用同一邀请码服务实例，否则消耗与回滚会串到另一份仓库视图。
  const invitationCodes = createInvitationCodeService({ repository: invitationCodeRepository, now: Date.now });
  const assembled: readonly AdmissionPlugin[] = [
    createInvitationCodeAdmissionPlugin({ invitationCodes }),
    createOpenAdmissionPlugin(),
  ];
  const services = createAccountServices(
    accountRepository, createInMemoryFriendRepository(accountRepository),
    { ...records, stats: overrides.gameStatsRepository ?? records.stats },
    invitationCodeRepository,
    createInMemorySessionStore(),
    {
      sessionTtlMs: config.sessionTtlMs,
      admissionPlugins: assembled.filter((plugin) => config.registrationPlugins.includes(plugin.descriptor.id)),
      admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(),
      invitationCodes,
      aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
      customScriptRepository: createInMemoryCustomScriptRepository(),
      aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 7)),
    },
  );
  // 只复用测试密码摘要，登录仍走真实的密码验证和会话签发。
  const passwordHash = await (fixturePasswordHash ??= createPasswordHasher().hash(PASSWORD));
  for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5', 'observer']) {
    const result = await accountRepository.insert({
      id: randomUUID() as AccountId,
      username,
      email: `${username}@qq.com`,
      displayName: username,
      avatar: null,
      avatarVersion: null,
      avatarFrameId: null,
      bubbleThemeId: null,
      cardBackId: null,
      loadingAnimation: 'book',
      recordsVisibility: 'public',
      tutorialSeen: false,
      sessionEpoch: 0, browserEpoch: 0, browserId: null,
      passwordHash,
      status: 'active',
      role: 'user',
      createdAt: Date.now(),
      lastActiveAt: null,
    });
    if (result !== 'inserted') throw new Error(`Could not seed fixture account ${username}: ${result}`);
  }
  const captcha = createCaptchaService();
  const container = { ...services, storage: 'memory' as const, close: async () => {} };
  const server = await createServer({ config, container, captcha,
    logger: { info() {}, warn() {}, error() {} }, ...options });
  return Object.assign(server, { captcha, services, container });
}
export function captchaInput(server: { captcha: ReturnType<typeof createCaptchaService> }) {
  const issued = server.captcha.issue();
  return { captchaId: issued.id, captcha: issued.code };
}
