import type {
  AccountAiTrialRecord, AiTrialConfigRecord, AiTrialDailyUsageRecord, AiTrialPreferenceMode, AiTrialRepository,
  Account, AccountRepository, AiPresetRecord, AiPresetRepository, AiTrialTotalsRecord, TrialTokenUsage,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { cleanTrialTokens, reservableUsage, trialChannelMatches } from '../ai-trial-reservation.js';

export function createInMemoryAiTrialRepository(
  owners?: AccountRepository & { snapshot?(id: AccountId): Account | undefined },
  presets?: AiPresetRepository & { snapshot?(id: string): AiPresetRecord | undefined },
): AiTrialRepository {
  const attempts = new Map<string, {
    accountId: AccountId; periodKey: string; resetGeneration: number;
    state: 'reserved' | 'dispatched' | 'settled' | 'cancelled';
  }>();
  let config: AiTrialConfigRecord | undefined;
  const accounts = new Map<AccountId, AccountAiTrialRecord>();
  const daily = new Map<string, AiTrialDailyUsageRecord>();

  function getOrInitAccount(accountId: AccountId, at: number): AccountAiTrialRecord {
    return accounts.get(accountId) ?? {
      accountId,
      resetGeneration: 0,
      mode: 'auto',
      periodKey: null,
      usedRequests: 0,
      bonusRequests: 0,
      disabled: false,
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      updatedAt: at,
    };
  }

  function addTokens(accountId: AccountId, periodKey: string, tokens: TrialTokenUsage, at: number) {
    const acc = getOrInitAccount(accountId, at);
    accounts.set(accountId, {
      ...acc,
      inputTokens: acc.inputTokens + tokens.inputTokens,
      cachedTokens: acc.cachedTokens + tokens.cachedTokens,
      outputTokens: acc.outputTokens + tokens.outputTokens,
      updatedAt: at,
    });
    const day = daily.get(periodKey) ?? {
      periodKey, usedRequests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
    };
    daily.set(periodKey, {
      ...day,
      inputTokens: day.inputTokens + tokens.inputTokens,
      cachedTokens: day.cachedTokens + tokens.cachedTokens,
      outputTokens: day.outputTokens + tokens.outputTokens,
      updatedAt: at,
    });
  }

  return {
    async getConfig() {
      return config ? { ...config } : undefined;
    },
    async saveConfig(record) {
      const configVersion = (config?.configVersion ?? 0) + 1;
      if (!Number.isSafeInteger(configVersion)) throw new Error('trial config version exhausted');
      config = { ...record, configVersion };
      return { ...config };
    },
    async getAccountUsage(accountId) {
      const row = accounts.get(accountId);
      return row ? { ...row } : undefined;
    },
    async listAccountUsages(limit = 100) {
      return [...accounts.values()]
        .filter(row => row.usedRequests > 0 || row.bonusRequests !== 0 || row.disabled)
        .sort((a, b) => b.updatedAt - a.updatedAt || b.usedRequests - a.usedRequests)
        .slice(0, limit)
        .map(row => ({ ...row }));
    },
    async setAccountMode(accountId, mode: AiTrialPreferenceMode, at) {
      const next: AccountAiTrialRecord = { ...getOrInitAccount(accountId, at), mode, updatedAt: at };
      accounts.set(accountId, next);
      return { ...next };
    },
    async adjustAccount(accountId, patch, at) {
      const current = getOrInitAccount(accountId, at);
      const next: AccountAiTrialRecord = {
        ...current,
        ...(patch.bonusRequests !== undefined ? { bonusRequests: patch.bonusRequests } : {}),
        ...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
        ...(patch.resetUsed ? { usedRequests: 0, resetGeneration: current.resetGeneration + 1 } : {}),
        updatedAt: at,
      };
      if (!Number.isSafeInteger(next.resetGeneration)) throw new Error('trial reset generation exhausted');
      accounts.set(accountId, next);
      return { ...next };
    },
    async getDailyUsage(periodKey) {
      const row = daily.get(periodKey);
      return row ? { ...row } : undefined;
    },
    async getTotals(): Promise<AiTrialTotalsRecord> {
      let usedRequests = 0, inputTokens = 0, cachedTokens = 0, outputTokens = 0;
      for (const row of daily.values()) {
        usedRequests += row.usedRequests;
        inputTokens += row.inputTokens;
        cachedTokens += row.cachedTokens;
        outputTokens += row.outputTokens;
      }
      return { usedRequests, inputTokens, cachedTokens, outputTokens };
    },
    async reserve(input, now) {
      const { accountId, periodKey, attemptId } = input;
      const owner = owners?.snapshot ? owners.snapshot(accountId) : await owners?.findById(accountId);
      const preset = presets?.snapshot ? presets.snapshot(input.presetId) : await presets?.find(input.presetId);
      if (!config || !trialChannelMatches(input, config, preset, owner?.status) || attempts.has(attemptId)) return false;
      const at = now();
      const account = getOrInitAccount(accountId, at);
      const day = daily.get(periodKey) ?? {
        periodKey, usedRequests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
      };
      const used = reservableUsage(input, config, account, day.usedRequests, at);
      if (used === undefined) return false;
      attempts.set(attemptId, { accountId, periodKey, resetGeneration: account.resetGeneration, state: 'reserved' });
      accounts.set(accountId, { ...account, periodKey, usedRequests: used + 1, updatedAt: at });
      daily.set(periodKey, { ...day, usedRequests: day.usedRequests + 1, updatedAt: at });
      return true;
    },
    async dispatch(id) {
      const attempt = attempts.get(id);
      if (attempt?.state !== 'reserved') return false;
      attempt.state = 'dispatched';
      return true;
    },
    async cancel(id, at) {
      const attempt = attempts.get(id);
      if (attempt?.state !== 'reserved') return;
      const account = accounts.get(attempt.accountId);
      const day = daily.get(attempt.periodKey);
      if (!account || !day) throw new Error('trial ledger missing');
      if (account.periodKey === attempt.periodKey && account.resetGeneration === attempt.resetGeneration) {
        accounts.set(account.accountId, { ...account, usedRequests: Math.max(0, account.usedRequests - 1), updatedAt: at });
      }
      daily.set(day.periodKey, { ...day, usedRequests: Math.max(0, day.usedRequests - 1), updatedAt: at });
      attempt.state = 'cancelled';
    },
    async settle(id, tokens, at) {
      const attempt = attempts.get(id);
      if (attempt?.state !== 'dispatched') return;
      addTokens(attempt.accountId, attempt.periodKey, cleanTrialTokens(tokens), at);
      attempt.state = 'settled';
    },
    async recordRequest(accountId, periodKey, at) {
      const acc = getOrInitAccount(accountId, at);
      if (acc.periodKey === null || acc.periodKey <= periodKey) {
        const usedRequests = acc.periodKey === periodKey ? acc.usedRequests + 1 : 1;
        accounts.set(accountId, { ...acc, periodKey, usedRequests, updatedAt: at });
      }
      const day = daily.get(periodKey) ?? {
        periodKey, usedRequests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
      };
      daily.set(periodKey, { ...day, usedRequests: day.usedRequests + 1, updatedAt: at });
    },
    async recordTokens(accountId, periodKey, tokens, at) {
      addTokens(accountId, periodKey, tokens, at);
    },
  };
}
