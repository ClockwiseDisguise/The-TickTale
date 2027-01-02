import {
  createCredentialCipher, createInvitationCodeAdmissionPlugin, createInvitationCodeService, createOpenAdmissionPlugin,
  type AdmissionPlugin, type CredentialCipher, type InvitationCodeRepository, type InvitationCodeService,
  type RegistrationSubjectRepository,
} from '@ticktale/accounts';
import {
  createCachedAdmissionPluginStateRepository,
  createInMemoryRoomHistory, createPostgresRoomHistory, type RoomHistoryRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAiTrialRepository, createInMemoryAdmissionPluginStateRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore,
  createInMemoryStorySaveRepository, createInMemoryGuestStoryStore, createInMemoryModeUsageRepository,
  createPostgresAccountRepository, createPostgresAdmissionPluginStateRepository, createPostgresAiPresetRepository,
  createPostgresAiSettingsRepository, createPostgresAiTrialRepository, createPostgresCaptchaSettings, createPostgresFeedback, createPostgresNotices,
  createPostgresAvatarFrameRepository, createPostgresBubbleThemeRepository, createPostgresCardBackRepository,
  createPostgresCustomScriptRepository,
  createPostgresDatabase,
  createPostgresFriendRepository, createPostgresInvitationCodeRepository,
  createPostgresRegistrationSubjectRepository, createPostgresStorySaveRepository, createPostgresGuestStoryStore, createPostgresModeUsageRepository,
  createRedisClient, createRedisSessionStore, migratePostgresDatabase, PostgresPool,
  type StorySaveRepository, type GuestStoryStore, type ModeUsageRepository,
} from '@ticktale/persistence';
import type { ServerConfig, StorageKind } from './env.js';
import { ConfigurationError } from './env.js';
import { lockPgliteDirectory } from './pglite-lock.js';
import { createSubjectDigest } from './admission/subject-digest.js';
import { createUstcQqProofAdmissionPlugin } from './admission/ustc-qq-proof.js';
import { createDatabaseRecordRepositories, createMemoryRecordRepositories } from './record-repositories.js';
import { safeFailure, type Logger } from './logger.js';
import { createAccountServices } from '../application/accounts/services.js';
import type { AccountServices } from '../application/accounts/services.js';

export interface AccountContainer extends AccountServices {
  readonly storage: StorageKind;
  readonly storySaves?: StorySaveRepository;
  readonly guestStories?: GuestStoryStore;
  readonly modeUsage?: ModeUsageRepository;
  readonly roomHistory?: RoomHistoryRepository;
  close(): Promise<void>;
}

function readAiSettingsCipher(config: ServerConfig, logger: Logger): CredentialCipher | undefined {
  if (!config.aiCredentialKey) {
    logger.warn('TICKTALE_AI_CREDENTIAL_KEY is not set: AI model settings are unavailable');
    return undefined;
  }
  return createCredentialCipher(Buffer.from(config.aiCredentialKey, 'base64'));
}

interface AdmissionComposition {
  readonly invitationCodes: InvitationCodeService;
  readonly admissionPlugins: readonly AdmissionPlugin[];
}

/**
 * 插件列表只有这一处真相：按当前构建实际装配的插件校验白名单，未知 id 在启动时抛
 * ConfigurationError（避免拼错后静默关闭注册），再按白名单筛选交给 createAccountServices。
 * USTC 插件始终在 assembled 里：白名单拼错必须在启动时就失败，与摘要密钥是否配置无关。
 */
function composeAdmissions(
  config: ServerConfig,
  invitationCodeRepository: InvitationCodeRepository,
  subjects: RegistrationSubjectRepository,
  now: () => number,
  logger: Logger,
  warnOnOpen: boolean,
): AdmissionComposition {
  const invitationCodes = createInvitationCodeService({ repository: invitationCodeRepository, now });
  const assembled: readonly AdmissionPlugin[] = [
    createInvitationCodeAdmissionPlugin({ invitationCodes }),
    createOpenAdmissionPlugin(),
    createUstcQqProofAdmissionPlugin({
      subjects,
      outboundIntervalMs: config.verificationOutboundIntervalMs,
      // 缺密钥只让 admit 一律 503：降级成明文或无盐摘要会让「一学号一账号」失效。
      ...(config.verificationSubjectKey ? { digest: createSubjectDigest(config.verificationSubjectKey) } : {}),
      logger,
    }),
  ];
  const available = new Set(assembled.map((plugin) => plugin.descriptor.id));
  for (const id of config.registrationPlugins) {
    if (!available.has(id)) {
      throw new ConfigurationError(`TICKTALE_REGISTRATION_PLUGINS contains an unknown plugin id: ${id}`);
    }
  }
  const admissionPlugins = assembled.filter((plugin) => config.registrationPlugins.includes(plugin.descriptor.id));
  if (warnOnOpen && admissionPlugins.some((plugin) => plugin.descriptor.id === 'open')) {
    logger.warn('admission plugin "open" is enabled: public registration is available');
  }
  // 启用了 USTC 却忘配密钥时，HTTP handler 对 admission-unavailable 跳过 error 日志，插件自己也只留一行 info，
  // 部署会静默 503。白名单没列它就不必告警：这条通道根本没开。
  // 不受 skipAdmissionWarning 影响：CLI 建号只是不该触发「公开注册」告警，缺密钥仍是配置错误。
  if (config.registrationPlugins.includes('ustc-qq-proof') && !config.verificationSubjectKey) {
    logger.warn('TICKTALE_VERIFICATION_SUBJECT_KEY is not set: the "ustc-qq-proof" admission plugin is assembled but every admission through it is rejected with 503 admission-unavailable');
  }
  return { invitationCodes, admissionPlugins };
}

export interface AccountContainerOptions {
  readonly now?: () => number;
  /** 运维入口（CLI 建号）强制装配 open 只是为了建号，不应触发公开注册告警。 */
  readonly skipAdmissionWarning?: boolean;
}

/**
 * 组合根按环境变量选择适配器。memory 只服务单进程开发；pglite 是进程内
 * WASM PostgreSQL（无需外部服务，用于本机测试）；database 使用 PostgreSQL
 * 账号仓库与 Redis 会话存储，连接生命周期由这里统一关闭。
 */
export async function createAccountContainer(config: ServerConfig, logger: Logger, options: AccountContainerOptions = {}): Promise<AccountContainer> {
  const aiSettingsCipher = readAiSettingsCipher(config, logger);
  const now = options.now ?? Date.now;
  const warnOnOpen = options.skipAdmissionWarning !== true;
  if (config.storage === 'memory') {
    logger.warn('TICKTALE_STORAGE=memory: accounts and sessions are lost on restart; use database for deployments');
    const accounts = createInMemoryAccountRepository();
    const presets = createInMemoryAiPresetRepository();
    const records = createMemoryRecordRepositories(accounts);
    const invitationCodeRepository = createInMemoryInvitationCodeRepository();
    const { invitationCodes, admissionPlugins } = composeAdmissions(
      config, invitationCodeRepository, accounts.subjects, now, logger, warnOnOpen,
    );
    return {
      ...createAccountServices(
        accounts,
        createInMemoryFriendRepository(accounts),
        records,
        invitationCodeRepository,
        createInMemorySessionStore(),
        {
          sessionTtlMs: config.sessionTtlMs,
          admissionPlugins,
          admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(),
          invitationCodes,
          logger,
          aiSettingsRepository: createInMemoryAiSettingsRepository(),
          aiPresetRepository: presets,
          aiTrialRepository: createInMemoryAiTrialRepository(accounts, presets),
          avatarFrameRepository: createInMemoryAvatarFrameRepository(),
          bubbleThemeRepository: createInMemoryBubbleThemeRepository(),
          cardBackRepository: createInMemoryCardBackRepository(),
          customScriptRepository: createInMemoryCustomScriptRepository(),
          ...(aiSettingsCipher ? { aiSettingsCipher } : {}),
          now,
        },
      ),
      storage: 'memory',
      storySaves: createInMemoryStorySaveRepository(),
      guestStories: createInMemoryGuestStoryStore(),
      modeUsage: createInMemoryModeUsageRepository(records.gameArchive),
      roomHistory: createInMemoryRoomHistory(),
      close: async () => {},
    };
  }

  if (config.storage === 'pglite') {
    const { createPgliteDatabase, migratePgliteDatabase } = await import('@ticktale/persistence/pglite');
    const unlock = config.dataDir ? await lockPgliteDirectory(config.dataDir) : undefined;
    let handle: ReturnType<typeof createPgliteDatabase> | undefined;
    let closing: Promise<void> | undefined;
    const close = () => closing ??= (async () => {
      try { await handle?.client.close(); }
      finally { unlock?.(); }
    })();
    try {
      handle = createPgliteDatabase({ dataDir: config.dataDir });
      const { db } = handle;
      const records = createDatabaseRecordRepositories(db);
      const invitationCodeRepository = createPostgresInvitationCodeRepository(db);
      const { invitationCodes, admissionPlugins } = composeAdmissions(
        config, invitationCodeRepository, createPostgresRegistrationSubjectRepository(db), now, logger, warnOnOpen,
      );
      await migratePgliteDatabase(db);
      logger.warn(config.dataDir
        ? `TICKTALE_STORAGE=pglite: local database at ${config.dataDir}; sessions are kept in memory`
        : 'TICKTALE_STORAGE=pglite: in-process database; accounts and sessions are lost on restart');
      return {
        ...createAccountServices(
          createPostgresAccountRepository(db),
          createPostgresFriendRepository(db),
          records,
          invitationCodeRepository,
          createInMemorySessionStore(),
          {
            sessionTtlMs: config.sessionTtlMs,
            admissionPlugins,
            admissionPluginStateRepository: createCachedAdmissionPluginStateRepository(createPostgresAdmissionPluginStateRepository(db)),
            feedback: createPostgresFeedback(db),
            notices: createPostgresNotices(db),
            captchaSettings: await createPostgresCaptchaSettings(db, now),
            invitationCodes,
            logger,
            aiSettingsRepository: createPostgresAiSettingsRepository(db),
            aiPresetRepository: createPostgresAiPresetRepository(db),
            aiTrialRepository: createPostgresAiTrialRepository(db),
            avatarFrameRepository: createPostgresAvatarFrameRepository(db),
            bubbleThemeRepository: createPostgresBubbleThemeRepository(db),
            cardBackRepository: createPostgresCardBackRepository(db),
            customScriptRepository: createPostgresCustomScriptRepository(db),
            ...(aiSettingsCipher ? { aiSettingsCipher } : {}),
            now,
          },
        ),
        storage: 'pglite',
        storySaves: createPostgresStorySaveRepository(db),
        guestStories: createPostgresGuestStoryStore(db),
        modeUsage: createPostgresModeUsageRepository(db),
        roomHistory: createPostgresRoomHistory(db),
        close,
      };
    } catch (error) {
      await close();
      throw error;
    }
  }

  const pool = new PostgresPool({ connectionString: config.databaseUrl });
  pool.on('error', (error) => logger.error('postgres pool error', safeFailure(error)));
  const database = createPostgresDatabase(pool);
  const records = createDatabaseRecordRepositories(database);
  const invitationCodeRepository = createPostgresInvitationCodeRepository(database);
  const redis = createRedisClient({ url: config.redisUrl });
  redis.on('error', (error) => logger.error('redis client error', safeFailure(error)));
  try {
    const { invitationCodes, admissionPlugins } = composeAdmissions(
      config, invitationCodeRepository, createPostgresRegistrationSubjectRepository(database), now, logger, warnOnOpen,
    );
    if (config.migrateOnStart) await migratePostgresDatabase(database);
    await redis.connect();

    let closed = false;
    return {
      ...createAccountServices(
        createPostgresAccountRepository(database),
        createPostgresFriendRepository(database),
        records,
        invitationCodeRepository,
        createRedisSessionStore(redis, { keyPrefix: config.sessionKeyPrefix }),
        {
          sessionTtlMs: config.sessionTtlMs,
          admissionPlugins,
          admissionPluginStateRepository: createCachedAdmissionPluginStateRepository(createPostgresAdmissionPluginStateRepository(database)),
          feedback: createPostgresFeedback(database),
          notices: createPostgresNotices(database),
          captchaSettings: await createPostgresCaptchaSettings(database, now),
          invitationCodes,
          logger,
          aiSettingsRepository: createPostgresAiSettingsRepository(database),
          aiPresetRepository: createPostgresAiPresetRepository(database),
          aiTrialRepository: createPostgresAiTrialRepository(database),
          avatarFrameRepository: createPostgresAvatarFrameRepository(database),
          bubbleThemeRepository: createPostgresBubbleThemeRepository(database),
          cardBackRepository: createPostgresCardBackRepository(database),
          customScriptRepository: createPostgresCustomScriptRepository(database),
          ...(aiSettingsCipher ? { aiSettingsCipher } : {}),
          now,
        },
      ),
      storage: 'database',
      storySaves: createPostgresStorySaveRepository(database),
      guestStories: createPostgresGuestStoryStore(database),
      modeUsage: createPostgresModeUsageRepository(database),
      roomHistory: createPostgresRoomHistory(database),
      async close() {
        if (closed) return;
        closed = true;
        try {
          if (redis.isOpen) await redis.quit();
        } finally {
          await pool.end();
        }
      },
    };
  } catch (error) {
    // 装配或连接失败都要收回已打开的连接，不能把原始错误留在半开状态。
    try {
      if (redis.isOpen) await redis.quit();
    } catch {}
    await pool.end();
    throw error;
  }
}
