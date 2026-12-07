import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { createCredentialCipher, type GameStatsRepository } from '@ticktale/accounts';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryCustomScriptRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { createServer, type ServerOptions } from '../../src/server.js';

export const PASSWORD = 'CorrectHorseBatteryStaple1';
export const ROOM_KEY = 'Night-26';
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
    ...overrides.env,
  });
  const records = createMemoryRecordRepositories();
  const services = createAccountServices(
    createInMemoryAccountRepository(), createInMemoryFriendRepository(),
    { ...records, stats: overrides.gameStatsRepository ?? records.stats },
    createInMemoryInvitationCodeRepository(),
    createInMemorySessionStore(),
    {
      sessionTtlMs: config.sessionTtlMs,
      aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
      customScriptRepository: createInMemoryCustomScriptRepository(),
      aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 7)),
    },
  );
  for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5', 'observer']) {
    await services.accounts.register({ username, password: PASSWORD, email: `${username}@qq.com`, displayName: username });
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
