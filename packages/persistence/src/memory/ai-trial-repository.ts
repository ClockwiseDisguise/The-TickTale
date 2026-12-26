import type {
  AccountAiTrialRecord, AiTrialConfigRecord, AiTrialDailyUsageRecord, AiTrialPreferenceMode, AiTrialRepository,
  AiTrialTotalsRecord,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

export function createInMemoryAiTrialRepository(): AiTrialRepository {
  let config: AiTrialConfigRecord | undefined;
  const accounts = new Map<AccountId, AccountAiTrialRecord>();
  const daily = new Map<string, AiTrialDailyUsageRecord>();

  function getOrInitAccount(accountId: AccountId, at: number): AccountAiTrialRecord {
    return accounts.get(accountId) ?? {
      accountId,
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

  return {
    async getConfig() {
      return config ? { ...config } : undefined;
    },
    async saveConfig(record) {
      config = { ...record };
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
        ...(patch.resetUsed ? { usedRequests: 0 } : {}),
        updatedAt: at,
      };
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
    },
  };
}
