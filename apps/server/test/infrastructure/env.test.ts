import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readServerConfig } from '../../src/infrastructure/env.js';

describe('server configuration', () => {
  it('ignores retired process-wide delivery settings', () => {
    const env = { TICKTALE_AI_DELIVERY_FIRST_WINDOW_MS: '7000', TICKTALE_AI_DELIVERY_INTERVAL_MS: '1500',
      TICKTALE_AI_DELIVERY_MIN_DELAY_MS: '10000', TICKTALE_AI_DELIVERY_MAX_DELAY_MS: '30000' };
    expect(readServerConfig(env)).toEqual(readServerConfig({}));
    expect(readServerConfig({ ...env, TICKTALE_AI_DELIVERY_INTERVAL_MS: undefined,
      TICKTALE_AI_DELIVERY_MAX_DELAY_MS: '9999' })).toEqual(readServerConfig({}));
  });
  it('defaults to persistent local storage and disabled registration', () => {
    expect(readServerConfig({})).toEqual({
      llmTraceRetentionDays: 7,
      storage: 'pglite',
      dataDir: fileURLToPath(new URL('../../../../.data/ticktale', import.meta.url)),
      registrationPlugins: [],
      host: '127.0.0.1',
      port: 8787,
      sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
      sessionKeyPrefix: 'ticktale:session:',
      cookieName: 'ticktale_session',
      secureCookies: false,
      corsOrigins: [],
      authRateLimit: { max: 20, windowMs: 60_000 },
      admissionRateLimit: { max: 10, windowMs: 60_000 },
      friendsRateLimit: { max: 30, windowMs: 60_000 },
      adminRateLimit: { max: 60, windowMs: 60_000 },
      aiSettingsRateLimit: { max: 20, windowMs: 60_000 },
      recordsRateLimit: { max: 60, windowMs: 60_000 },
      scriptsRateLimit: { max: 60, windowMs: 60_000 },
      bodyLimitBytes: 16 * 1024,
      avatarBodyLimitBytes: 3 * 1024 * 1024,
      aiSettingsBodyLimitBytes: 32 * 1024,
    });
  });

  it('parses, trims and deduplicates the admission plugin whitelist', () => {
    expect(readServerConfig({ TICKTALE_REGISTRATION_PLUGINS: 'open,invitation-code' }).registrationPlugins)
      .toEqual(['open', 'invitation-code']);
    expect(readServerConfig({ TICKTALE_REGISTRATION_PLUGINS: ' open , invitation-code ,open ' }).registrationPlugins)
      .toEqual(['open', 'invitation-code']);
    expect(readServerConfig({ TICKTALE_REGISTRATION_PLUGINS: '   ' }).registrationPlugins).toEqual([]);
    expect(readServerConfig({}).registrationPlugins).toEqual([]);
  });

  it('selects database storage only with both connection URLs', () => {
    const config = readServerConfig({
      TICKTALE_STORAGE: 'database',
      DATABASE_URL: 'postgres://ticktale:secret@127.0.0.1:5432/ticktale',
      REDIS_URL: 'redis://127.0.0.1:6379',
      TICKTALE_MIGRATE_ON_START: 'true',
    });
    expect(config.storage).toBe('database');
    if (config.storage !== 'database') throw new Error('expected database storage');
    expect(config.databaseUrl).toBe('postgres://ticktale:secret@127.0.0.1:5432/ticktale');
    expect(config.redisUrl).toBe('redis://127.0.0.1:6379');
    expect(config.migrateOnStart).toBe(true);

    expect(() => readServerConfig({ TICKTALE_STORAGE: 'database' })).toThrow(/DATABASE_URL/);
    expect(() => readServerConfig({
      TICKTALE_STORAGE: 'database', DATABASE_URL: 'postgres://127.0.0.1/db',
    })).toThrow(/REDIS_URL/);
    expect(() => readServerConfig({
      TICKTALE_STORAGE: 'database', DATABASE_URL: 'mysql://127.0.0.1/db', REDIS_URL: 'redis://127.0.0.1:6379',
    })).toThrow(/DATABASE_URL/);
    expect(() => readServerConfig({
      TICKTALE_STORAGE: 'database', DATABASE_URL: 'postgres://127.0.0.1/db', REDIS_URL: 'http://127.0.0.1:6379',
    })).toThrow(/REDIS_URL/);
  });

  it('selects the in-process pglite storage without connection URLs', () => {
    const config = readServerConfig({ TICKTALE_STORAGE: 'pglite' });
    if (config.storage !== 'pglite') throw new Error('expected pglite storage');
    expect(config.dataDir).toBe(fileURLToPath(new URL('../../../../.data/ticktale', import.meta.url)));

    const persisted = readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: ' ./.ticktale/pglite ' });
    if (persisted.storage !== 'pglite') throw new Error('expected pglite storage');
    expect(persisted.dataDir).toBe('./.ticktale/pglite');
  });

  it('accepts a base64-encoded 32-byte AI credential key', () => {
    const key = Buffer.alloc(32, 3).toString('base64');
    expect(readServerConfig({ TICKTALE_AI_CREDENTIAL_KEY: key }).aiCredentialKey).toBe(key);
    expect(readServerConfig({}).aiCredentialKey).toBeUndefined();
  });

  it('parses an exact CORS origin allow list', () => {
    expect(readServerConfig({
      TICKTALE_CORS_ORIGIN: 'http://127.0.0.1:5173, https://ticktale.example',
    }).corsOrigins).toEqual(['http://127.0.0.1:5173', 'https://ticktale.example']);
    expect(() => readServerConfig({ TICKTALE_CORS_ORIGIN: 'http://127.0.0.1:5173/path' })).toThrow(/CORS_ORIGIN/);
    expect(() => readServerConfig({ TICKTALE_CORS_ORIGIN: '127.0.0.1:5173' })).toThrow(/CORS_ORIGIN/);
  });

  it.each([
    { TICKTALE_REGISTRATION_PLUGINS: 'Open' }, { TICKTALE_REGISTRATION_PLUGINS: 'a' },
    { TICKTALE_REGISTRATION_PLUGINS: 'open,!' }, { TICKTALE_STORAGE: 'sqlite' }, { PORT: '0' }, { PORT: 'abc' },
    { TICKTALE_SECURE_COOKIES: 'yes' }, { TICKTALE_COOKIE_NAME: 'bad name' },
    { TICKTALE_SESSION_TTL_MS: '0' }, { TICKTALE_BODY_LIMIT_BYTES: '999' },
    { TICKTALE_AVATAR_BODY_LIMIT_BYTES: '1024' },
    { TICKTALE_AUTH_RATE_LIMIT: '0' }, { TICKTALE_AUTH_RATE_WINDOW_MS: '10' },
    { TICKTALE_ADMISSION_RATE_LIMIT: '0' }, { TICKTALE_ADMISSION_RATE_WINDOW_MS: '10' },
    { TICKTALE_FRIENDS_RATE_LIMIT: '0' }, { TICKTALE_FRIENDS_RATE_WINDOW_MS: '10' },
    { TICKTALE_ADMIN_RATE_LIMIT: '0' }, { TICKTALE_ADMIN_RATE_WINDOW_MS: '10' },
    { TICKTALE_AI_SETTINGS_RATE_LIMIT: '0' }, { TICKTALE_AI_SETTINGS_RATE_WINDOW_MS: '10' },
    { TICKTALE_RECORDS_RATE_LIMIT: '0' }, { TICKTALE_RECORDS_RATE_WINDOW_MS: '10' },
    { TICKTALE_SCRIPTS_RATE_LIMIT: '0' }, { TICKTALE_SCRIPTS_RATE_WINDOW_MS: '10' },
    { TICKTALE_AI_SETTINGS_BODY_LIMIT_BYTES: '0' },
    { TICKTALE_AI_CREDENTIAL_KEY: 'not-a-key' },
    { TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(16, 1).toString('base64') },
  ])('rejects invalid configuration: %j', (env) => {
    expect(() => readServerConfig(env)).toThrow();
  });
});

it('accepts positive whole trace retention days', () => {
  expect(readServerConfig({ TICKTALE_LLM_TRACE_RETENTION_DAYS: '3' }).llmTraceRetentionDays).toBe(3);
  for (const value of ['0', '1.5', '-5']) expect(() => readServerConfig({ TICKTALE_LLM_TRACE_RETENTION_DAYS: value })).toThrow();
});

it('reads optional LLM timeout overrides and rejects out-of-range values', () => {
  const config = readServerConfig({
    TICKTALE_PLAYER_TIMEOUT_MS: '20000',
    TICKTALE_PLAYER_THINKING_TIMEOUT_MS: '75000',
    TICKTALE_PLAYER_SPEECH_MIN_REMAINING_MS: '6000',
    TICKTALE_PLAYER_THINKING_SPEECH_MIN_REMAINING_MS: '15000',
    TICKTALE_PLAYER_TOTAL_BUDGET_MS: '90000',
    TICKTALE_STORYTELLER_TIMEOUT_MS: '35000',
    TICKTALE_STORYTELLER_THINKING_TIMEOUT_MS: '80000',
    TICKTALE_STORYTELLER_TOTAL_BUDGET_MS: '120000',
    TICKTALE_AI_ACTION_TURN_DEADLINE_MS: '45000',
    TICKTALE_AI_OPTIONAL_TURN_DEADLINE_MS: '90000',
  });
  expect(config.llmTimeouts).toEqual({
    playerTimeoutMs: 20_000,
    playerThinkingTimeoutMs: 75_000,
    playerSpeechMinRemainingMs: 6_000,
    playerThinkingSpeechMinRemainingMs: 15_000,
    playerTotalBudgetMs: 90_000,
    storytellerTimeoutMs: 35_000,
    storytellerThinkingTimeoutMs: 80_000,
    storytellerTotalBudgetMs: 120_000,
    actionTurnDeadlineMs: 45_000,
    optionalTurnDeadlineMs: 90_000,
  });
  expect(() => readServerConfig({ TICKTALE_STORYTELLER_TOTAL_BUDGET_MS: '500' })).toThrow(/TICKTALE_STORYTELLER_TOTAL_BUDGET_MS/);
  expect(() => readServerConfig({ TICKTALE_PLAYER_TIMEOUT_MS: '600001' })).toThrow(/TICKTALE_PLAYER_TIMEOUT_MS/);
});
