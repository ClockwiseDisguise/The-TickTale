import {
  createInMemoryAccountRepository, createInMemoryFriendRepository, createInMemoryGameStatsRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore, createPostgresAccountRepository,
  createPostgresDatabase, createPostgresFriendRepository, createPostgresGameStatsRepository,
  createPostgresInvitationCodeRepository, createPostgresRegistrationInvitationRepository, createRedisClient, createRedisSessionStore,
  migratePostgresDatabase, PostgresPool,
} from '@ticktale/persistence';
import type { ServerConfig, StorageKind } from '../config/env.js';
import type { Logger } from '../logger.js';
import { createAccountServices } from './services.js';
import type { AccountServices } from './services.js';

export interface AccountContainer extends AccountServices {
  readonly storage: StorageKind;
  close(): Promise<void>;
}

/**
 * 组合根按环境变量选择适配器。memory 只服务单进程开发；pglite 是进程内
 * WASM PostgreSQL（无需外部服务，用于本机测试）；database 使用 PostgreSQL
 * 账号仓库与 Redis 会话存储，连接生命周期由这里统一关闭。
 */
export async function createAccountContainer(config: ServerConfig, logger: Logger, options: { readonly now?: () => number } = {}): Promise<AccountContainer> {
  if (config.storage === 'memory') {
    logger.warn('TICKTALE_STORAGE=memory: accounts and sessions are lost on restart; use database for deployments');
    return {
      ...createAccountServices(
        createInMemoryAccountRepository(),
        createInMemoryFriendRepository(),
        createInMemoryGameStatsRepository(),
        createInMemoryInvitationCodeRepository(),
        createInMemorySessionStore(),
        { sessionTtlMs: config.sessionTtlMs, now: options.now },
      ),
      storage: 'memory',
      close: async () => {},
    };
  }

  if (config.storage === 'pglite') {
    const { createPgliteDatabase, migratePgliteDatabase } = await import('@ticktale/persistence/pglite');
    const { client, db } = createPgliteDatabase({ dataDir: config.dataDir });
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
        createPostgresGameStatsRepository(db),
        createPostgresInvitationCodeRepository(db),
        createInMemorySessionStore(),
        { sessionTtlMs: config.sessionTtlMs, now: options.now, registrationInvitations: createPostgresRegistrationInvitationRepository(db) },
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
      createPostgresGameStatsRepository(database),
      createPostgresInvitationCodeRepository(database),
      createRedisSessionStore(redis, { keyPrefix: config.sessionKeyPrefix }),
      { sessionTtlMs: config.sessionTtlMs, now: options.now, registrationInvitations: createPostgresRegistrationInvitationRepository(database) },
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
