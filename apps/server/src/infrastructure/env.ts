import { fileURLToPath } from 'node:url';
import { DEFAULT_SESSION_TTL_MS } from '@ticktale/accounts';

export type StorageKind = 'memory' | 'pglite' | 'database';

export interface LlmTimeoutConfig {
  readonly playerTimeoutMs?: number;
  readonly playerThinkingTimeoutMs?: number;
  readonly playerSpeechMinRemainingMs?: number;
  readonly playerThinkingSpeechMinRemainingMs?: number;
  readonly playerTotalBudgetMs?: number;
  readonly storytellerTimeoutMs?: number;
  readonly storytellerThinkingTimeoutMs?: number;
  readonly storytellerTotalBudgetMs?: number;
  readonly actionTurnDeadlineMs?: number;
  readonly optionalTurnDeadlineMs?: number;
}

interface BaseServerConfig {
  /** 准入插件白名单；为空表示禁止注册。后台只能在白名单内启停。 */
  readonly registrationPlugins: readonly string[];
  readonly host: string;
  readonly port: number;
  readonly llmTraceRetentionDays: number;
  readonly sessionTtlMs: number;
  readonly sessionKeyPrefix: string;
  readonly cookieName: string;
  readonly secureCookies: boolean;
  readonly voice?: { url: string; roomsFile?: string; settingsFile?: string; tls?: { ca: string; cert: string; key: string } };
  readonly corsOrigins: readonly string[];
  readonly authRateLimit: { readonly max: number; readonly windowMs: number };
  /** 按 ${ip}:${pluginId} 计数的准入限流，专门压制失败尝试与枚举。 */
  readonly admissionRateLimit: { readonly max: number; readonly windowMs: number };
  readonly friendsRateLimit: { readonly max: number; readonly windowMs: number };
  readonly adminRateLimit: { readonly max: number; readonly windowMs: number };
  readonly aiSettingsRateLimit: { readonly max: number; readonly windowMs: number };
  readonly recordsRateLimit: { readonly max: number; readonly windowMs: number };
  readonly scriptsRateLimit: { readonly max: number; readonly windowMs: number };
  /** 32 字节主密钥的 base64；缺失时 AI 模型配置接口不可用。 */
  readonly aiCredentialKey?: string;
  /**
   * subject 摘要密钥，32 字节的 base64；缺失时 USTC 插件照常装配但 admit 一律 503。
   * 学号空间很小，弱密钥下能读日志或库的人可离线枚举还原明文学号，因此存在时必须够强。
   * 轮换会让全部已注册学号的占用失效，部署时必须纳入密钥备份。
   */
  readonly verificationSubjectKey?: string;
  /** 出站最小间隔；上游站点要求相邻请求间隔 ≥ 1 秒。 */
  readonly verificationOutboundIntervalMs: number;
  readonly inputCapacityChars?: number;
  readonly llmTimeouts?: LlmTimeoutConfig;
  readonly bodyLimitBytes: number;
  /** 头像 Data URL 比普通 JSON 大，单独放开；解码后的图片上限由 accounts 裁定。 */
  readonly avatarBodyLimitBytes: number;
  /** AI 配置有多条长地址与密钥，按 schema 上限单独放开，避免合法请求先被 16 KB 拒绝。 */
  readonly aiSettingsBodyLimitBytes: number;
}

export interface MemoryServerConfig extends BaseServerConfig {
  readonly storage: 'memory';
}

export interface PgliteServerConfig extends BaseServerConfig {
  readonly storage: 'pglite';
  /** 未设置时使用进程内存数据库。 */
  readonly dataDir?: string;
}

export interface DatabaseServerConfig extends BaseServerConfig {
  readonly storage: 'database';
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly migrateOnStart: boolean;
}

export type ServerConfig = MemoryServerConfig | PgliteServerConfig | DatabaseServerConfig;

export class ConfigurationError extends Error {
  override readonly name = 'ConfigurationError';
}

type Env = Readonly<Record<string, string | undefined>>;

const MAX_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;

/** 启动配置只读一次；错误信息不包含连接串或任何凭据。 */
export function readServerConfig(env: Env = process.env): ServerConfig {
  const storage = readStorage(env);
  const aiCredentialKey = readAiCredentialKey(env);
  const verificationSubjectKey = readVerificationSubjectKey(env);
  const llmTimeouts = readLlmTimeouts(env);
  const base: BaseServerConfig = {
    registrationPlugins: readPluginIds(env, 'TICKTALE_REGISTRATION_PLUGINS'),
    llmTraceRetentionDays: readInteger(env, 'TICKTALE_LLM_TRACE_RETENTION_DAYS', 7, 1, Math.floor(Number.MAX_SAFE_INTEGER / 86_400_000)),
    ...(readText(env, 'TICKTALE_PLAYER_INPUT_CAPACITY_CHARS') && {
      inputCapacityChars: readInteger(env, 'TICKTALE_PLAYER_INPUT_CAPACITY_CHARS', 1, 1, Number.MAX_SAFE_INTEGER),
    }),
    ...(llmTimeouts && { llmTimeouts }),
    host: readText(env, 'HOST') ?? '127.0.0.1',
    port: readInteger(env, 'PORT', 8787, 1, 65535),
    sessionTtlMs: readInteger(env, 'TICKTALE_SESSION_TTL_MS', DEFAULT_SESSION_TTL_MS, 1, MAX_SESSION_TTL_MS),
    sessionKeyPrefix: readText(env, 'TICKTALE_SESSION_KEY_PREFIX') ?? 'ticktale:session:',
    cookieName: readCookieName(env),
    secureCookies: readBoolean(env, 'TICKTALE_SECURE_COOKIES', false),
    voice: readVoice(env, storage),
    corsOrigins: readOrigins(env),
    authRateLimit: {
      max: readInteger(env, 'TICKTALE_AUTH_RATE_LIMIT', 20, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_AUTH_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    admissionRateLimit: {
      max: readInteger(env, 'TICKTALE_ADMISSION_RATE_LIMIT', 10, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_ADMISSION_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    friendsRateLimit: {
      max: readInteger(env, 'TICKTALE_FRIENDS_RATE_LIMIT', 30, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_FRIENDS_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    adminRateLimit: {
      max: readInteger(env, 'TICKTALE_ADMIN_RATE_LIMIT', 60, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_ADMIN_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    aiSettingsRateLimit: {
      max: readInteger(env, 'TICKTALE_AI_SETTINGS_RATE_LIMIT', 20, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_AI_SETTINGS_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    recordsRateLimit: {
      max: readInteger(env, 'TICKTALE_RECORDS_RATE_LIMIT', 60, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_RECORDS_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    scriptsRateLimit: {
      max: readInteger(env, 'TICKTALE_SCRIPTS_RATE_LIMIT', 60, 1, 10_000),
      windowMs: readInteger(env, 'TICKTALE_SCRIPTS_RATE_WINDOW_MS', 60_000, 1_000, 3_600_000),
    },
    ...(aiCredentialKey ? { aiCredentialKey } : {}),
    ...(verificationSubjectKey ? { verificationSubjectKey } : {}),
    // 下限 1000：上游站点明确要求每个请求间隔至少 1 秒，配置不能把它压得更密。
    verificationOutboundIntervalMs: readInteger(env, 'TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS', 1_000, 1_000, 3_600_000),
    bodyLimitBytes: readInteger(env, 'TICKTALE_BODY_LIMIT_BYTES', 16 * 1024, 1_024, 1024 * 1024),
    avatarBodyLimitBytes: readInteger(
      env, 'TICKTALE_AVATAR_BODY_LIMIT_BYTES', 3 * 1024 * 1024, 64 * 1024, 8 * 1024 * 1024,
    ),
    aiSettingsBodyLimitBytes: readInteger(
      env, 'TICKTALE_AI_SETTINGS_BODY_LIMIT_BYTES', 32 * 1024, 1_024, 1024 * 1024,
    ),
  };

  if (storage === 'memory') return { ...base, storage };

  if (storage === 'pglite') {
    return { ...base, storage, dataDir: readText(env, 'TICKTALE_PGLITE_DATA_DIR') ?? fileURLToPath(new URL('../../../../.data/ticktale', import.meta.url)) };
  }

  return {
    ...base,
    storage,
    databaseUrl: readUrl(env, 'DATABASE_URL', ['postgres:', 'postgresql:']),
    redisUrl: readUrl(env, 'REDIS_URL', ['redis:', 'rediss:']),
    migrateOnStart: readBoolean(env, 'TICKTALE_MIGRATE_ON_START', false),
  };
}

function readStorage(env: Env): StorageKind {
  const value = readText(env, 'TICKTALE_STORAGE') ?? 'pglite';
  if (value !== 'memory' && value !== 'pglite' && value !== 'database') {
    throw new ConfigurationError('TICKTALE_STORAGE must be "memory", "pglite" or "database"');
  }
  return value;
}

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

function readPluginIds(env: Env, name: string): readonly string[] {
  const raw = readText(env, name);
  if (raw === undefined) return [];
  const ids = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
  for (const id of ids) {
    if (!PLUGIN_ID_PATTERN.test(id)) {
      throw new ConfigurationError(`${name} entries must match ${PLUGIN_ID_PATTERN.source}`);
    }
  }
  return [...new Set(ids)];
}

function readVoice(env: Env, storage: StorageKind): BaseServerConfig['voice'] {
  const url = readText(env, 'TICKTALE_VOICE_URL');
  if (!url) return;
  const target = new URL(url);
  if (target.username || target.password || target.search || target.hash || target.pathname !== '/') throw new Error('Invalid voice endpoint');
  const roomsFile = readText(env, 'TICKTALE_VOICE_ROOMS_FILE');
  const settingsFile = readText(env, 'TICKTALE_VOICE_SETTINGS_FILE') ??
    (storage === 'memory' ? undefined : fileURLToPath(new URL('../../../../.data/voice-settings.json', import.meta.url)));
  if (target.protocol === 'ws:' && target.hostname === '127.0.0.1') return { url, roomsFile, settingsFile };
  const ca = readText(env, 'TICKTALE_VOICE_CA');
  const cert = readText(env, 'TICKTALE_VOICE_CERT');
  const key = readText(env, 'TICKTALE_VOICE_KEY');
  if (target.protocol !== 'wss:' || !ca || !cert || !key) throw new Error('Remote voice requires WSS and client certificates');
  if (!roomsFile) throw new Error('Remote voice requires TICKTALE_VOICE_ROOMS_FILE');
  return { url, roomsFile, settingsFile, tls: { ca, cert, key } };
}

function readText(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function readRequired(env: Env, name: string): string {
  const value = readText(env, name);
  if (!value) throw new ConfigurationError(`${name} is required when TICKTALE_STORAGE=database`);
  return value;
}

function readUrl(env: Env, name: string, protocols: readonly string[]): string {
  const value = readRequired(env, name);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigurationError(`${name} must be an absolute URL`);
  }
  if (!protocols.includes(url.protocol)) {
    throw new ConfigurationError(`${name} must use ${protocols.join(' or ')}`);
  }
  return value;
}

function readOptionalInteger(env: Env, name: string, min: number, max: number): number | undefined {
  if (readText(env, name) === undefined) return undefined;
  return readInteger(env, name, min, min, max);
}

const LLM_TIMEOUT_ENV_FIELDS = [
  ['playerTimeoutMs', 'TICKTALE_PLAYER_TIMEOUT_MS'],
  ['playerThinkingTimeoutMs', 'TICKTALE_PLAYER_THINKING_TIMEOUT_MS'],
  ['playerSpeechMinRemainingMs', 'TICKTALE_PLAYER_SPEECH_MIN_REMAINING_MS'],
  ['playerThinkingSpeechMinRemainingMs', 'TICKTALE_PLAYER_THINKING_SPEECH_MIN_REMAINING_MS'],
  ['playerTotalBudgetMs', 'TICKTALE_PLAYER_TOTAL_BUDGET_MS'],
  ['storytellerTimeoutMs', 'TICKTALE_STORYTELLER_TIMEOUT_MS'],
  ['storytellerThinkingTimeoutMs', 'TICKTALE_STORYTELLER_THINKING_TIMEOUT_MS'],
  ['storytellerTotalBudgetMs', 'TICKTALE_STORYTELLER_TOTAL_BUDGET_MS'],
  ['actionTurnDeadlineMs', 'TICKTALE_AI_ACTION_TURN_DEADLINE_MS'],
  ['optionalTurnDeadlineMs', 'TICKTALE_AI_OPTIONAL_TURN_DEADLINE_MS'],
] as const;

function readLlmTimeouts(env: Env): LlmTimeoutConfig | undefined {
  const entries = LLM_TIMEOUT_ENV_FIELDS.flatMap(([key, name]) => {
    const value = readOptionalInteger(env, name, 1_000, 600_000);
    return value === undefined ? [] : [[key, value] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function readInteger(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = readText(env, name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new ConfigurationError(`${name} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigurationError(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

function readBoolean(env: Env, name: string, fallback: boolean): boolean {
  const raw = readText(env, name);
  if (raw === undefined) return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ConfigurationError(`${name} must be "true" or "false"`);
}

/** 只接受 32 字节的 base64；错误信息不回显密钥内容。 */
function readAiCredentialKey(env: Env): string | undefined {
  const value = readText(env, 'TICKTALE_AI_CREDENTIAL_KEY');
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(value) || Buffer.from(value, 'base64').length !== 32) {
    throw new ConfigurationError('TICKTALE_AI_CREDENTIAL_KEY must be a base64-encoded 32-byte key');
  }
  return value;
}

/**
 * subject 摘要密钥与 AI 主密钥同一套强度要求：学号只有「≤4 字母前缀 + 6–12 位数字」的空间，
 * 弱密钥（可猜的口令、单字符）等于把摘要做成可离线枚举的字典，读日志或库的人能还原明文学号，
 * 也能对任意学号做「是否已注册」判定。缺失仍然合法：插件照常装配，admit 一律 503。
 * 错误信息只提变量名与格式要求，绝不回显密钥内容。
 */
function readVerificationSubjectKey(env: Env): string | undefined {
  const value = readText(env, 'TICKTALE_VERIFICATION_SUBJECT_KEY');
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(value) || Buffer.from(value, 'base64').length !== 32) {
    throw new ConfigurationError('TICKTALE_VERIFICATION_SUBJECT_KEY must be a base64-encoded 32-byte key');
  }
  return value;
}

function readCookieName(env: Env): string {
  const value = readText(env, 'TICKTALE_COOKIE_NAME') ?? 'ticktale_session';
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new ConfigurationError('TICKTALE_COOKIE_NAME must contain only letters, digits, underscores or hyphens');
  }
  return value;
}

function readOrigins(env: Env): readonly string[] {
  const raw = readText(env, 'TICKTALE_CORS_ORIGIN');
  if (raw === undefined) return [];
  return raw.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new ConfigurationError('TICKTALE_CORS_ORIGIN entries must be absolute http(s) origins');
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || url.origin !== entry || url.pathname !== '/' || url.search || url.hash
      || url.username || url.password) {
      throw new ConfigurationError('TICKTALE_CORS_ORIGIN entries must be origins without paths, credentials or trailing slashes');
    }
    return url.origin;
  });
}
