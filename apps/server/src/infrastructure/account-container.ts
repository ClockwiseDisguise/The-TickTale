import { createCredentialCipher, type CredentialCipher } from '@ticktale/accounts';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore,
  createPostgresAccountRepository, createPostgresAiPresetRepository, createPostgresAiSettingsRepository,
  createPostgresAvatarFrameRepository, createPostgresBubbleThemeRepository, createPostgresCardBackRepository,
  createPostgresCustomScriptRepository,
  createPostgresDatabase,
  createPostgresFriendRepository, createPostgresInvitationCodeRepository,
  createRedisClient, createRedisSessionStore, migratePostgresDatabase, PostgresPool,
} from '@ticktale/persistence';
import type { ServerConfig, StorageKind } from './env.js';
import { createDatabaseRecordRepositories, createMemoryRecordRepositories } from './record-repositories.js';
import type { Logger } from './logger.js';
import { createAccountServices } from '../application/accounts/services.js';
import type { AccountServices } from '../application/accounts/services.js';

export interface AccountContainer extends AccountServices {
  readonly storage: StorageKind;
  close(): Promise<void>;
}

function readAiSettingsCipher(config: ServerConfig, logger: Logger): CredentialCipher | undefined {
  if (!config.aiCredentialKey) {
    logger.warn('TICKTALE_AI_CREDENTIAL_KEY is not set: AI model settings are unavailable');
    return undefined;
  }
  return createCredentialCipher(Buffer.from(config.aiCredentialKey, 'base64'));
}

/**
 * 组合根按环境变量选择适配器。memory 只服务单进程开发；pglite 是进程内
 * WASM PostgreSQL（无需外部服务，用于本机测试）；database 使用 PostgreSQL
 * 账号仓库与 Redis 会话存储，连接生命周期由这里统一关闭。
 */
export async function createAccountContainer(config: ServerConfig, logger: Logger, options: { readonly now?: () => number } = {}): Promise<AccountContainer> {
  const aiSettingsCipher = readAiSettingsCipher(config, logger);
  if (config.storage === 'memory') {
    logger.warn('TICKTALE_STORAGE=memory: accounts and sessions are lost on restart; use database for deployments');
    const records = createMemoryRecordRepositories();
    return {
      ...createAccountServices(
        createInMemoryAccountRepository(),
        createInMemoryFriendRepository(),
        records,
        createInMemoryInvitationCodeRepository(),
        createInMemorySessionStore(),
        {
          sessionTtlMs: config.sessionTtlMs,
          aiSettingsRepository: createInMemoryAiSettingsRepository(),
          aiPresetRepository: createInMemoryAiPresetRepository(),
          avatarFrameRepository: createInMemoryAvatarFrameRepository(),
          bubbleThemeRepository: createInMemoryBubbleThemeRepository(),
          cardBackRepository: createInMemoryCardBackRepository(),
          customScriptRepository: createInMemoryCustomScriptRepository(),
          ...(aiSettingsCipher ? { aiSettingsCipher } : {}),
          now: options.now,
        },
      ),
      storage: 'memory',
      close: async () => {},
    };
  }

  if (config.storage === 'pglite') {
    const { createPgliteDatabase, migratePgliteDatabase } = await import('@ticktale/persistence/pglite');
    const { client, db } = createPgliteDatabase({ dataDir: config.dataDir });
    const records = createDatabaseRecordRepositories(db);
    try {
      await migratePgliteDatabase(db);
    } catch (error) {
      await client.close();
      throw error;
    }
    logger.warn(config.dataDir
      ? `TICKTALE_STORAGE=pglite: local database at ${config.dataDir}; sessions are kept in memory`
      : 'TICKTALE_STORAGE=pglite: in-process database; accounts and sessions are lost on restart');
    let closed = false;
    return {
      ...createAccountServices(
        createPostgresAccountRepository(db),
        createPostgresFriendRepository(db),
        records,
        createPostgresInvitationCodeRepository(db),
        createInMemorySessionStore(),
        {
          sessionTtlMs: config.sessionTtlMs,
          aiSettingsRepository: createPostgresAiSettingsRepository(db),
          aiPresetRepository: createPostgresAiPresetRepository(db),
          avatarFrameRepository: createPostgresAvatarFrameRepository(db),
          bubbleThemeRepository: createPostgresBubbleThemeRepository(db),
          cardBackRepository: createPostgresCardBackRepository(db),
          customScriptRepository: createPostgresCustomScriptRepository(db),
          ...(aiSettingsCipher ? { aiSettingsCipher } : {}),
          now: options.now,
        },
      ),
      storage: 'pglite',
      async close() {
        if (closed) return;
        closed = true;
        await client.close();
      },
    };
  }

  const pool = new PostgresPool({ connectionString: config.databaseUrl });
  pool.on('error', (error) => logger.error('postgres pool error', error));
  const database = createPostgresDatabase(pool);
  const records = createDatabaseRecordRepositories(database);
  try {
    if (config.migrateOnStart) await migratePostgresDatabase(database);
  } catch (error) {
    await pool.end();
    throw error;
  }

  const redis = createRedisClient({ url: config.redisUrl });
  redis.on('error', (error) => logger.error('redis client error', error));
  try {
    await redis.connect();
  } catch (error) {
    await pool.end();
    throw error;
  }

  let closed = false;
  return {
    ...createAccountServices(
      createPostgresAccountRepository(database),
      createPostgresFriendRepository(database),
      records,
      createPostgresInvitationCodeRepository(database),
      createRedisSessionStore(redis, { keyPrefix: config.sessionKeyPrefix }),
      {
        sessionTtlMs: config.sessionTtlMs,
        aiSettingsRepository: createPostgresAiSettingsRepository(database),
        aiPresetRepository: createPostgresAiPresetRepository(database),
        avatarFrameRepository: createPostgresAvatarFrameRepository(database),
        bubbleThemeRepository: createPostgresBubbleThemeRepository(database),
        cardBackRepository: createPostgresCardBackRepository(database),
        customScriptRepository: createPostgresCustomScriptRepository(database),
        ...(aiSettingsCipher ? { aiSettingsCipher } : {}),
        now: options.now,
      },
    ),
    storage: 'database',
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
}
