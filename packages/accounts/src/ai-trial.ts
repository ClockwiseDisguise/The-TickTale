import {
  AI_PRESET_ID_PATTERN, AI_REASONING_EFFORTS, AI_THINKING_MODES, MAX_AI_API_KEY_LENGTH, MAX_AI_MODEL_LENGTH,
  MAX_AI_OUTPUT_TOKENS, type AccountId, type AiModelCapabilities, type AiReasoningEffort, type AiThinkingMode,
} from '@ticktale/core';
import type { AiModelEntry } from './ai-settings.js';
import { normalizeBaseUrl } from './ai/base-url.js';
import { AccountError } from './errors.js';
import type {
  AccountAiTrialRecord, AccountRepository, AiPresetRepository, AiTrialConfigRecord, AiTrialPreferenceMode, AiTrialRepository,
  CredentialCipher, TrialReservationInput, TrialTokenUsage,
} from './ports.js';

const TRIAL_KEY_AAD = 'ai-trial-config' as AccountId;
const BEIJING_RESET_OFFSET_MS = 4 * 60 * 60 * 1000; // UTC+8 04:00 == UTC+4 00:00

export const DEFAULT_TRIAL_ACCOUNT_QUOTA = 250;
export const DEFAULT_TRIAL_DAILY_SITE_LIMIT = 3_000;
export const DEFAULT_TRIAL_MAX_AI_SEATS = 0;

export function trialPeriodKey(nowMs: number): string {
  const shifted = new Date(nowMs + BEIJING_RESET_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function nextTrialResetAt(nowMs: number): number {
  const shifted = new Date(nowMs + BEIJING_RESET_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + 1) - BEIJING_RESET_OFFSET_MS;
}

export type AiTrialUnavailableReason =
  | 'disabled'
  | 'unconfigured'
  | 'account-disabled'
  | 'account-exhausted'
  | 'site-daily-exhausted'
  | 'seat-limit';

export interface AccountAiTrialView {
  readonly enabled: boolean;
  readonly available: boolean;
  readonly mode: 'trial' | 'personal';
  readonly explicitMode: AiTrialPreferenceMode;
  readonly eligible: boolean;
  readonly accountQuota: number;
  readonly accountUsed: number;
  readonly accountRemaining: number;
  readonly siteDailyLimit: number;
  readonly siteDailyUsed: number;
  readonly siteDailyRemaining: number;
  readonly nextResetAt: number;
  readonly maxAiSeats: number;
  readonly modelLabel: string | null;
  readonly unavailableReason: AiTrialUnavailableReason | null;
}

export interface AdminAiTrialConfigView {
  readonly enabled: boolean;
  readonly presetId: string | null;
  readonly presetName: string | null;
  readonly baseUrl: string | null;
  readonly presetAvailable: boolean;
  readonly model: string;
  readonly hasKey: boolean;
  readonly thinking: AiThinkingMode;
  readonly reasoningEffort: AiReasoningEffort;
  readonly maxTokens: number | null;
  readonly defaultAccountQuota: number;
  readonly dailySiteLimit: number;
  readonly maxAiSeats: number;
  readonly updatedAt: number | null;
}

export interface AdminAiTrialAccountEntry {
  readonly accountId: AccountId;
  readonly username: string;
  readonly displayName: string;
  readonly mode: AiTrialPreferenceMode;
  readonly usedRequests: number;
  readonly bonusRequests: number;
  readonly effectiveQuota: number;
  readonly remainingRequests: number;
  readonly disabled: boolean;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly updatedAt: number;
}

export interface AdminAiTrialOverview {
  readonly config: AdminAiTrialConfigView;
  readonly today: {
    readonly periodKey: string;
    readonly nextResetAt: number;
    readonly usedRequests: number;
    readonly dailySiteLimit: number;
    readonly inputTokens: number;
    readonly cachedTokens: number;
    readonly outputTokens: number;
  };
  readonly totals: {
    readonly usedRequests: number;
    readonly inputTokens: number;
    readonly cachedTokens: number;
    readonly outputTokens: number;
  };
  readonly accounts: readonly AdminAiTrialAccountEntry[];
}

export interface UpdateAdminAiTrialConfigInput {
  readonly enabled: boolean;
  readonly presetId: string | null;
  readonly model: string;
  readonly apiKey?: string;
  readonly thinking?: AiThinkingMode;
  readonly reasoningEffort?: AiReasoningEffort;
  readonly maxTokens?: number | null;
  readonly defaultAccountQuota: number;
  readonly dailySiteLimit: number;
  readonly maxAiSeats: number;
}

export interface TestAdminAiTrialConfigInput {
  readonly presetId: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly thinking?: AiThinkingMode;
  readonly reasoningEffort?: AiReasoningEffort;
  readonly maxTokens?: number | null;
}

export interface AdjustAccountAiTrialInput {
  readonly bonusRequests?: number;
  readonly disabled?: boolean;
  readonly resetUsed?: boolean;
}

export interface ResolvedOwnerAiSelection {
  readonly source: 'trial' | 'personal';
  readonly credentials: readonly AiModelEntry[];
  readonly blockedReason?: AiTrialUnavailableReason;
  readonly periodKey?: string;
  readonly reservation?: Omit<TrialReservationInput, 'attemptId'>;
}

export interface AiTrialServiceDeps {
  readonly repository: AiTrialRepository;
  readonly presets: AiPresetRepository;
  readonly accounts: AccountRepository;
  readonly cipher?: CredentialCipher;
  readonly now: () => number;
}

export interface AiTrialService {
  getAccountView(accountId: AccountId, hasPersonalCredentials: boolean): Promise<AccountAiTrialView>;
  setAccountMode(accountId: AccountId, mode: 'trial' | 'personal'): Promise<void>;
  resolveTrialCredentialForAccount(
    accountId: AccountId,
    options?: { readonly aiSeatCount?: number; readonly hasPersonalCredentials?: boolean },
  ): Promise<ResolvedOwnerAiSelection>;
  reserve(input: TrialReservationInput): Promise<boolean>;
  dispatch(attemptId: string): Promise<boolean>;
  cancel(attemptId: string): Promise<void>;
  settle(attemptId: string, tokens: TrialTokenUsage): Promise<void>;
  recordTrialRequest(accountId: AccountId, periodKey?: string): Promise<void>;
  recordTrialTokens(
    accountId: AccountId,
    tokens: { readonly inputTokens: number; readonly cachedTokens: number; readonly outputTokens: number },
    periodKey?: string,
  ): Promise<void>;
  getAdminOverview(): Promise<AdminAiTrialOverview>;
  updateAdminConfig(input: UpdateAdminAiTrialConfigInput): Promise<AdminAiTrialOverview>;
  resolveAdminTestTarget(input: TestAdminAiTrialConfigInput): Promise<{
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly model: string;
    readonly capabilities?: AiModelCapabilities;
    readonly thinking?: Exclude<AiThinkingMode, 'auto'>;
    readonly reasoningEffort?: Exclude<AiReasoningEffort, 'auto'>;
    readonly maxTokens?: number;
  }>;
  adjustAccount(accountId: AccountId, input: AdjustAccountAiTrialInput): Promise<AdminAiTrialAccountEntry>;
}

const DEFAULT_CONFIG: Omit<AiTrialConfigRecord, 'updatedAt'> = {
  configVersion: 1,
  enabled: false,
  presetId: null,
  presetRevision: 1,
  model: '',
  encryptedKey: null,
  thinking: 'auto',
  reasoningEffort: 'auto',
  maxTokens: null,
  defaultAccountQuota: DEFAULT_TRIAL_ACCOUNT_QUOTA,
  dailySiteLimit: DEFAULT_TRIAL_DAILY_SITE_LIMIT,
  maxAiSeats: DEFAULT_TRIAL_MAX_AI_SEATS,
};

function sanitizeConfig(record: AiTrialConfigRecord | undefined): AiTrialConfigRecord {
  return record ?? { ...DEFAULT_CONFIG, updatedAt: 0 };
}

function dailyAccountQuota(config: AiTrialConfigRecord, usage: AccountAiTrialRecord | undefined, periodKey: string) {
  const effectiveQuota = Math.max(0, config.defaultAccountQuota + (usage?.bonusRequests ?? 0));
  const usedRequests = usage?.periodKey === periodKey ? usage.usedRequests : 0;
  return { effectiveQuota, usedRequests, remainingRequests: Math.max(0, effectiveQuota - usedRequests) };
}

function validateModelId(model: string) {
  const trimmed = model.trim();
  if (!trimmed || trimmed.length > MAX_AI_MODEL_LENGTH) {
    throw new AccountError('invalid-ai-settings', 'AI model name is invalid');
  }
  return trimmed;
}

export function createAiTrialService(deps: AiTrialServiceDeps): AiTrialService {
  async function loadResolvedConfig() {
    const raw = await deps.repository.getConfig();
    const config = sanitizeConfig(raw);
    const preset = config.presetId ? await deps.presets.find(config.presetId) : undefined;
    const presetAvailable = !!preset && preset.disabledAt === null;
    let baseUrl: string | null = null;
    if (presetAvailable) {
      try { baseUrl = normalizeBaseUrl(preset.baseUrl); } catch { baseUrl = null; }
    }
    const revisionMatches = !!preset && preset.revision === config.presetRevision;
    let decryptedKey: string | null = null;
    if (config.encryptedKey && revisionMatches && deps.cipher) {
      try {
        const value = deps.cipher.decrypt(TRIAL_KEY_AAD, config.encryptedKey).trim();
        if (value) decryptedKey = value;
      } catch {
        decryptedKey = null;
      }
    }
    const hasKey = decryptedKey !== null;
    const channelReady = config.enabled && presetAvailable && baseUrl !== null && !!config.model.trim() && hasKey;
    return { raw, config, preset, presetAvailable, baseUrl, decryptedKey, hasKey, channelReady };
  }

  function buildTrialEntry(resolved: Awaited<ReturnType<typeof loadResolvedConfig>>): AiModelEntry | null {
    if (!resolved.channelReady || !resolved.baseUrl || !resolved.decryptedKey || !resolved.preset) return null;
    const { config, preset } = resolved;
    const thinking = config.thinking === 'auto' ? undefined : config.thinking;
    const reasoningEffort = config.reasoningEffort === 'auto' ? undefined : config.reasoningEffort;
    return {
      id: 'trial_default',
      presetId: preset.id,
      provider: `体验·${preset.name}`,
      baseUrl: resolved.baseUrl,
      model: config.model.trim(),
      apiKey: resolved.decryptedKey,
      ...(thinking ? { thinking } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(config.maxTokens !== null ? { maxTokens: config.maxTokens } : {}),
      ...(preset.capabilities ? { capabilities: preset.capabilities } : {}),
    };
  }

  function effectiveModeFor(
    explicitMode: AiTrialPreferenceMode,
    hasPersonalCredentials: boolean,
    channelEnabled: boolean,
  ): 'trial' | 'personal' {
    if (explicitMode === 'trial') return 'trial';
    if (explicitMode === 'personal') return 'personal';
    if (hasPersonalCredentials) return 'personal';
    return channelEnabled ? 'trial' : 'personal';
  }

  return {
    async getAccountView(accountId, hasPersonalCredentials) {
      const nowMs = deps.now();
      const periodKey = trialPeriodKey(nowMs);
      const [resolved, usage, daily] = await Promise.all([
        loadResolvedConfig(),
        deps.repository.getAccountUsage(accountId),
        deps.repository.getDailyUsage(periodKey),
      ]);
      const { config, preset, channelReady } = resolved;
      const explicitMode = usage?.mode ?? 'auto';
      const mode = effectiveModeFor(explicitMode, hasPersonalCredentials, channelReady);
      const quota = dailyAccountQuota(config, usage, periodKey);
      const siteDailyLimit = config.dailySiteLimit;
      const siteDailyUsed = daily?.usedRequests ?? 0;
      const siteDailyRemaining = Math.max(0, siteDailyLimit - siteDailyUsed);
      const eligible = !(usage?.disabled ?? false);

      let unavailableReason: AiTrialUnavailableReason | null = null;
      if (!config.enabled) unavailableReason = 'disabled';
      else if (!channelReady) unavailableReason = 'unconfigured';
      else if (!eligible) unavailableReason = 'account-disabled';
      else if (quota.remainingRequests <= 0) unavailableReason = 'account-exhausted';
      else if (siteDailyRemaining <= 0) unavailableReason = 'site-daily-exhausted';

      return {
        enabled: config.enabled && channelReady,
        available: unavailableReason === null,
        mode,
        explicitMode,
        eligible,
        accountQuota: quota.effectiveQuota,
        accountUsed: quota.usedRequests,
        accountRemaining: quota.remainingRequests,
        siteDailyLimit,
        siteDailyUsed,
        siteDailyRemaining,
        nextResetAt: nextTrialResetAt(nowMs),
        maxAiSeats: config.maxAiSeats,
        modelLabel: channelReady && preset ? `${preset.name} · ${config.model.trim()}` : null,
        unavailableReason,
      };
    },

    async setAccountMode(accountId, mode) {
      await deps.repository.setAccountMode(accountId, mode, deps.now());
    },

    async resolveTrialCredentialForAccount(accountId, options = {}) {
      const nowMs = deps.now();
      const periodKey = trialPeriodKey(nowMs);
      const [resolved, usage, daily] = await Promise.all([
        loadResolvedConfig(),
        deps.repository.getAccountUsage(accountId),
        deps.repository.getDailyUsage(periodKey),
      ]);
      const explicitMode = usage?.mode ?? 'auto';
      const mode = effectiveModeFor(explicitMode, options.hasPersonalCredentials ?? false, resolved.channelReady);
      if (mode === 'personal') {
        return { source: 'personal', credentials: [] };
      }
      const { config, channelReady } = resolved;
      if (!config.enabled) return { source: 'trial', credentials: [], blockedReason: 'disabled', periodKey };
      if (!channelReady) return { source: 'trial', credentials: [], blockedReason: 'unconfigured', periodKey };
      if (usage?.disabled) return { source: 'trial', credentials: [], blockedReason: 'account-disabled', periodKey };
      if (dailyAccountQuota(config, usage, periodKey).remainingRequests <= 0) {
        return { source: 'trial', credentials: [], blockedReason: 'account-exhausted', periodKey };
      }
      const siteDailyRemaining = Math.max(0, config.dailySiteLimit - (daily?.usedRequests ?? 0));
      if (siteDailyRemaining <= 0) return { source: 'trial', credentials: [], blockedReason: 'site-daily-exhausted', periodKey };
      if (config.maxAiSeats > 0 && options.aiSeatCount !== undefined && options.aiSeatCount > config.maxAiSeats) {
        return { source: 'trial', credentials: [], blockedReason: 'seat-limit', periodKey };
      }
      const entry = buildTrialEntry(resolved);
      if (!entry) return { source: 'trial', credentials: [], blockedReason: 'unconfigured', periodKey };
      const reservation = Object.freeze({
        accountId, periodKey, configVersion: config.configVersion,
        presetId: entry.presetId, presetRevision: config.presetRevision,
        aiSeatCount: options.aiSeatCount ?? 0, hasPersonalCredentials: options.hasPersonalCredentials ?? false,
      });
      return { source: 'trial', credentials: [entry], periodKey, reservation };
    },

    reserve: input => deps.repository.reserve(input, deps.now),
    dispatch: attemptId => deps.repository.dispatch(attemptId, deps.now()),
    cancel: attemptId => deps.repository.cancel(attemptId, deps.now()),
    settle: (attemptId, tokens) => deps.repository.settle(attemptId, tokens, deps.now()),

    async recordTrialRequest(accountId, periodKey) {
      const nowMs = deps.now();
      await deps.repository.recordRequest(accountId, periodKey ?? trialPeriodKey(nowMs), nowMs);
    },

    async recordTrialTokens(accountId, tokens, periodKey) {
      const nowMs = deps.now();
      await deps.repository.recordTokens(accountId, periodKey ?? trialPeriodKey(nowMs), tokens, nowMs);
    },

    async getAdminOverview() {
      const nowMs = deps.now();
      const periodKey = trialPeriodKey(nowMs);
      const [resolved, daily, totals, usages] = await Promise.all([
        loadResolvedConfig(),
        deps.repository.getDailyUsage(periodKey),
        deps.repository.getTotals(),
        deps.repository.listAccountUsages(100),
      ]);
      const { raw, config, preset, presetAvailable, baseUrl, hasKey } = resolved;
      const profiles = usages.length ? await deps.accounts.findMany(usages.map(u => u.accountId)) : [];
      const profileMap = new Map(profiles.map(p => [p.id, p]));
      const accounts: AdminAiTrialAccountEntry[] = usages.map(row => {
        const profile = profileMap.get(row.accountId);
        return {
          accountId: row.accountId,
          username: profile?.username ?? row.accountId,
          displayName: profile?.displayName ?? row.accountId,
          mode: row.mode,
          bonusRequests: row.bonusRequests,
          ...dailyAccountQuota(config, row, periodKey),
          disabled: row.disabled,
          inputTokens: row.inputTokens,
          cachedTokens: row.cachedTokens,
          outputTokens: row.outputTokens,
          updatedAt: row.updatedAt,
        };
      });
      return {
        config: {
          enabled: config.enabled,
          presetId: config.presetId,
          presetName: preset?.name ?? null,
          baseUrl,
          presetAvailable,
          model: config.model,
          hasKey,
          thinking: config.thinking,
          reasoningEffort: config.reasoningEffort,
          maxTokens: config.maxTokens,
          defaultAccountQuota: config.defaultAccountQuota,
          dailySiteLimit: config.dailySiteLimit,
          maxAiSeats: config.maxAiSeats,
          updatedAt: raw ? raw.updatedAt : null,
        },
        today: {
          periodKey,
          nextResetAt: nextTrialResetAt(nowMs),
          usedRequests: daily?.usedRequests ?? 0,
          dailySiteLimit: config.dailySiteLimit,
          inputTokens: daily?.inputTokens ?? 0,
          cachedTokens: daily?.cachedTokens ?? 0,
          outputTokens: daily?.outputTokens ?? 0,
        },
        totals,
        accounts,
      };
    },

    async updateAdminConfig(input) {
      const existing = sanitizeConfig(await deps.repository.getConfig());
      const thinking = input.thinking ?? existing.thinking;
      const reasoningEffort = input.reasoningEffort ?? existing.reasoningEffort;
      if (!AI_THINKING_MODES.includes(thinking) || !AI_REASONING_EFFORTS.includes(reasoningEffort)) {
        throw new AccountError('invalid-ai-settings', 'Invalid AI trial generation controls');
      }
      const maxTokens = input.maxTokens === undefined ? existing.maxTokens : input.maxTokens;
      if (maxTokens !== null && (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > MAX_AI_OUTPUT_TOKENS)) {
        throw new AccountError('invalid-ai-settings', 'Invalid AI trial maxTokens');
      }
      for (const [label, value] of [
        ['defaultAccountQuota', input.defaultAccountQuota],
        ['dailySiteLimit', input.dailySiteLimit],
        ['maxAiSeats', input.maxAiSeats],
      ] as const) {
        if (!Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
          throw new AccountError('invalid-ai-settings', `Invalid ${label}`);
        }
      }

      let presetId = input.presetId;
      let presetRevision = existing.presetRevision;
      let presetCapabilities: AiModelCapabilities | undefined;
      if (presetId !== null) {
        if (!AI_PRESET_ID_PATTERN.test(presetId)) {
          throw new AccountError('invalid-ai-settings', 'Invalid AI preset id');
        }
        const preset = await deps.presets.find(presetId);
        if (!preset || preset.disabledAt !== null) {
          throw new AccountError('invalid-ai-settings', 'AI preset is unavailable');
        }
        presetRevision = preset.revision;
        presetCapabilities = preset.capabilities;
      }

      const model = input.model.trim();
      if (model.length > MAX_AI_MODEL_LENGTH) {
        throw new AccountError('invalid-ai-settings', 'AI model name is too long');
      }
      if (maxTokens !== null && presetCapabilities?.maxOutputTokens !== undefined && maxTokens > presetCapabilities.maxOutputTokens) {
        throw new AccountError('invalid-ai-settings', 'maxTokens exceeds preset capability');
      }

      const rawKey = input.apiKey?.trim() ?? '';
      if (rawKey.length > MAX_AI_API_KEY_LENGTH) {
        throw new AccountError('invalid-ai-settings', 'API key is too long');
      }
      let encryptedKey = existing.encryptedKey;
      const presetChanged = presetId !== existing.presetId || presetRevision !== existing.presetRevision;
      if (rawKey) {
        if (!deps.cipher) throw new AccountError('ai-settings-unavailable', 'AI credential cipher is unavailable');
        encryptedKey = deps.cipher.encrypt(TRIAL_KEY_AAD, rawKey);
      } else if (presetChanged) {
        encryptedKey = null;
      }

      if (input.enabled) {
        if (!presetId) throw new AccountError('invalid-ai-settings', 'Enabling AI trial requires a preset');
        validateModelId(model);
        if (!encryptedKey) throw new AccountError('invalid-ai-settings', 'Enabling AI trial requires an API key');
        if (!deps.cipher) throw new AccountError('ai-settings-unavailable', 'AI credential cipher is unavailable');
      }

      await deps.repository.saveConfig({
        enabled: input.enabled,
        presetId,
        presetRevision,
        model,
        encryptedKey,
        thinking,
        reasoningEffort,
        maxTokens,
        defaultAccountQuota: input.defaultAccountQuota,
        dailySiteLimit: input.dailySiteLimit,
        maxAiSeats: input.maxAiSeats,
        updatedAt: deps.now(),
      });
      return this.getAdminOverview();
    },

    async resolveAdminTestTarget(input) {
      if (!AI_PRESET_ID_PATTERN.test(input.presetId)) {
        throw new AccountError('invalid-ai-settings', 'Invalid AI preset id');
      }
      const preset = await deps.presets.find(input.presetId);
      if (!preset || preset.disabledAt !== null) {
        throw new AccountError('invalid-ai-settings', 'AI preset is unavailable');
      }
      const baseUrl = normalizeBaseUrl(preset.baseUrl);
      const model = validateModelId(input.model);
      const resolved = await loadResolvedConfig();
      const apiKey = input.apiKey?.trim()
        || (resolved.config.presetId === preset.id ? resolved.decryptedKey : '')
        || '';
      if (!apiKey) throw new AccountError('invalid-ai-settings', 'API key is required for testing');
      const thinking = input.thinking === undefined
        ? (resolved.config.thinking === 'auto' ? undefined : resolved.config.thinking)
        : (input.thinking === 'auto' ? undefined : input.thinking);
      const reasoningEffort = input.reasoningEffort === undefined
        ? (resolved.config.reasoningEffort === 'auto' ? undefined : resolved.config.reasoningEffort)
        : (input.reasoningEffort === 'auto' ? undefined : input.reasoningEffort);
      const maxTokens = input.maxTokens === undefined
        ? (resolved.config.maxTokens ?? undefined)
        : (input.maxTokens ?? undefined);
      return {
        baseUrl,
        apiKey,
        model,
        ...(preset.capabilities ? { capabilities: preset.capabilities } : {}),
        ...(thinking ? { thinking } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
      };
    },

    async adjustAccount(accountId, input) {
      const account = await deps.accounts.findById(accountId);
      if (!account) throw new AccountError('account-not-found', 'Account not found');
      if (input.bonusRequests !== undefined && (!Number.isSafeInteger(input.bonusRequests) || input.bonusRequests < -1_000_000 || input.bonusRequests > 1_000_000)) {
        throw new AccountError('invalid-ai-settings', 'Invalid bonusRequests');
      }
      const nowMs = deps.now();
      const updated = await deps.repository.adjustAccount(accountId, input, nowMs);
      const config = sanitizeConfig(await deps.repository.getConfig());
      return {
        accountId: updated.accountId,
        username: account.username,
        displayName: account.displayName,
        mode: updated.mode,
        bonusRequests: updated.bonusRequests,
        ...dailyAccountQuota(config, updated, trialPeriodKey(nowMs)),
        disabled: updated.disabled,
        inputTokens: updated.inputTokens,
        cachedTokens: updated.cachedTokens,
        outputTokens: updated.outputTokens,
        updatedAt: updated.updatedAt,
      };
    },
  };
}
