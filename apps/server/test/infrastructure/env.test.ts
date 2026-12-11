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
      verificationOutboundIntervalMs: 1_000,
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

  it('requires a base64-encoded 32-byte verification subject key when one is set', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    // 缺失与留空都保持「插件照常装配、admit 一律 503」的既有语义，不能改成启动失败。
    expect(readServerConfig({}).verificationSubjectKey).toBeUndefined();
    expect(readServerConfig({ TICKTALE_VERIFICATION_SUBJECT_KEY: '' }).verificationSubjectKey).toBeUndefined();
    expect(readServerConfig({ TICKTALE_VERIFICATION_SUBJECT_KEY: '  ' }).verificationSubjectKey).toBeUndefined();
    // 合法密钥按原样（去首尾空白）交给装配层；与 AI 主密钥一致，32 字节的无填充 base64 也接受。
    expect(readServerConfig({ TICKTALE_VERIFICATION_SUBJECT_KEY: ` ${key} ` }).verificationSubjectKey).toBe(key);
    expect(readServerConfig({ TICKTALE_VERIFICATION_SUBJECT_KEY: Buffer.alloc(32, 9).toString('base64').replace(/=$/, '') })
      .verificationSubjectKey).toBe(Buffer.alloc(32, 9).toString('base64').replace(/=$/, ''));

    // 学号空间只有「≤4 字母前缀 + 6–12 位数字」：弱密钥等于把摘要做成可离线枚举的字典。
    const rejected = [
      'changeme',
      'x',
      // 旧的 .env.example 生成方式（hex）不再是合法输入。
      'a'.repeat(64),
      // url-safe base64 与非 32 字节的 base64 都要拒绝。
      Buffer.alloc(32, 250).toString('base64url'),
      Buffer.alloc(16, 1).toString('base64'),
      Buffer.alloc(31, 1).toString('base64'),
      Buffer.alloc(33, 1).toString('base64'),
      `${key}extra`,
      'not a key',
    ];
    for (const value of rejected) {
      expect(() => readServerConfig({ TICKTALE_VERIFICATION_SUBJECT_KEY: value }))
        .toThrow(/TICKTALE_VERIFICATION_SUBJECT_KEY/);
    }
  });

  it('never echoes the verification subject key in the configuration error', () => {
    const secret = 'hunter2-but-long-enough-to-look-plausible-1234567890';
    try {
      readServerConfig({ TICKTALE_VERIFICATION_SUBJECT_KEY: secret });
      throw new Error('expected a ConfigurationError');
    } catch (error) {
      expect((error as Error).name).toBe('ConfigurationError');
      expect((error as Error).message).toContain('TICKTALE_VERIFICATION_SUBJECT_KEY');
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it('pins the outbound interval boundaries', () => {
    const read = (value?: string) => readServerConfig(
      value === undefined ? {} : { TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS: value },
    ).verificationOutboundIntervalMs;

    // 未设置时默认 1000；上下限恰好命中都合法。
    expect(read()).toBe(1_000);
    expect(read('2500')).toBe(2_500);
    expect(read('1000')).toBe(1_000);
    expect(read('3600000')).toBe(3_600_000);

    // 站点要求每个请求间隔至少 1 秒：低于下限必须启动失败，而不是把出站压得更密。
    for (const value of ['999', '0', '3600001', '99999999999999999999']) {
      expect(() => read(value)).toThrow(/TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS/);
    }
    // 非整数、非数字一律拒绝。
    for (const value of ['-1', '-1000', 'abc', '1.5', '1e3', '1000ms', ' 1000 x ']) {
      expect(() => read(value)).toThrow(/TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS must be an integer/);
    }
    // 现有行为：空串与全空白被 readText 当成「未设置」，静默回落默认值而不是报错。
    expect(read('')).toBe(1_000);
    expect(read('   ')).toBe(1_000);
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
