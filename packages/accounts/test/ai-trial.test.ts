import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createAiTrialService, createCredentialCipher, nextTrialResetAt, trialPeriodKey,
} from '../src/index.js';
import type {
  Account, AccountAiTrialRecord, AccountRepository, AiPresetRecord,
  AiTrialConfigRecord, AiTrialDailyUsageRecord, AiTrialRepository,
} from '../src/index.js';
import { createAiPresetTestRepository } from './ai-preset-test-kit.js';

const alice = 'account-alice' as AccountId;
const bob = 'account-bob' as AccountId;
const cipher = createCredentialCipher(Buffer.alloc(32, 7));

function preset(id: string, baseUrl: string, overrides: Partial<AiPresetRecord> = {}): AiPresetRecord {
  return { id, name: id, baseUrl, revision: 1, createdAt: 1, updatedAt: 1, disabledAt: null, ...overrides };
}

function accountRecord(id: AccountId, username: string, displayName: string): Account {
  return {
    id,
    username,
    email: `${username}@example.com`,
    displayName,
    sessionEpoch: 0, browserEpoch: 0, browserId: null,
    passwordHash: 'hash',
    avatar: null,
    avatarVersion: null,
    avatarFrameId: null,
    bubbleThemeId: null,
    cardBackId: null,
    loadingAnimation: 'book',
    createdAt: 1,
    lastActiveAt: null,
    recordsVisibility: 'public',
    tutorialSeen: true,
    role: 'user',
    status: 'active',
  };
}

function createFakeAccountRepository(records: readonly Account[]): AccountRepository {
  const byId = new Map(records.map(item => [item.id, item]));
  return {
    async findById(id: AccountId) { return byId.get(id); },
    async findMany(ids: readonly AccountId[]) {
      return ids.map((id: AccountId) => byId.get(id)).filter((item): item is Account => !!item);
    },
  } as unknown as AccountRepository;
}

function createMemoryTrialRepository(): AiTrialRepository {
  let config: AiTrialConfigRecord | undefined;
  const accounts = new Map<AccountId, AccountAiTrialRecord>();
  const daily = new Map<string, AiTrialDailyUsageRecord>();

  function ensureAccount(accountId: AccountId, at: number): AccountAiTrialRecord {
    const existing = accounts.get(accountId);
    if (existing) return existing;
    const created: AccountAiTrialRecord = {
      resetGeneration: 0,
      accountId, mode: 'auto', periodKey: null, usedRequests: 0, bonusRequests: 0, disabled: false,
      inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at,
    };
    accounts.set(accountId, created);
    return created;
  }

  return {
    async getConfig() { return config ? { ...config } : undefined; },
    async saveConfig(next) {
      config = { ...next, configVersion: (config?.configVersion ?? 0) + 1 };
      return { ...config };
    },
    async reserve() { throw new Error('unexpected trial reservation'); },
    async dispatch() { throw new Error('unexpected trial dispatch'); },
    async cancel() { throw new Error('unexpected trial cancellation'); },
    async settle() { throw new Error('unexpected trial receipt'); },
    async getAccountUsage(accountId) {
      const record = accounts.get(accountId);
      return record ? { ...record } : undefined;
    },
    async listAccountUsages(limit = 100) {
      return [...accounts.values()].slice(0, limit).map(item => ({ ...item }));
    },
    async setAccountMode(accountId, mode, at) {
      const base = ensureAccount(accountId, at);
      const next: AccountAiTrialRecord = { ...base, mode, updatedAt: at };
      accounts.set(accountId, next);
      return { ...next };
    },
    async adjustAccount(accountId, patch, at) {
      const base = ensureAccount(accountId, at);
      const next: AccountAiTrialRecord = {
        ...base,
        bonusRequests: patch.bonusRequests ?? base.bonusRequests,
        disabled: patch.disabled ?? base.disabled,
        usedRequests: patch.resetUsed ? 0 : base.usedRequests,
        updatedAt: at,
      };
      accounts.set(accountId, next);
      return { ...next };
    },
    async getDailyUsage(periodKey) {
      const record = daily.get(periodKey);
      return record ? { ...record } : undefined;
    },
    async getTotals() {
      let usedRequests = 0, inputTokens = 0, cachedTokens = 0, outputTokens = 0;
      for (const item of daily.values()) {
        usedRequests += item.usedRequests;
        inputTokens += item.inputTokens;
        cachedTokens += item.cachedTokens;
        outputTokens += item.outputTokens;
      }
      return { usedRequests, inputTokens, cachedTokens, outputTokens };
    },
    async recordRequest(accountId, periodKey, at) {
      const base = ensureAccount(accountId, at);
      if (base.periodKey === null || base.periodKey <= periodKey) {
        const usedRequests = base.periodKey === periodKey ? base.usedRequests + 1 : 1;
        accounts.set(accountId, { ...base, periodKey, usedRequests, updatedAt: at });
      }
      const day = daily.get(periodKey) ?? { periodKey, usedRequests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at };
      daily.set(periodKey, { ...day, usedRequests: day.usedRequests + 1, updatedAt: at });
    },
    async recordTokens(accountId, periodKey, tokens, at) {
      const base = ensureAccount(accountId, at);
      accounts.set(accountId, {
        ...base,
        inputTokens: base.inputTokens + tokens.inputTokens,
        cachedTokens: base.cachedTokens + tokens.cachedTokens,
        outputTokens: base.outputTokens + tokens.outputTokens,
        updatedAt: at,
      });
      const day = daily.get(periodKey) ?? { periodKey, usedRequests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, updatedAt: at };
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

function setup(initialNow = Date.parse('2026-06-15T05:00:00+08:00')) {
  let now = initialNow;
  const presets = createAiPresetTestRepository([
    preset('openai', 'https://api.openai.com/v1/chat/completions', { name: 'OpenAI' }),
    preset('deepseek', 'https://api.deepseek.com/v1/chat/completions', { name: 'DeepSeek' }),
  ]);
  const accounts = createFakeAccountRepository([
    accountRecord(alice, 'alice', '爱丽丝'),
    accountRecord(bob, 'bob', '鲍勃'),
  ]);
  const trial = createAiTrialService({
    repository: createMemoryTrialRepository(),
    presets: presets.repository,
    accounts,
    cipher,
    now: () => now,
  });
  return {
    trial,
    presets,
    setNow(value: number) { now = value; },
  };
}

describe('AI trial schedule (04:00 UTC+8)', () => {
  it('rolls the daily period key at 04:00 Beijing time', () => {
    const beforeReset = Date.parse('2026-06-15T03:59:59+08:00');
    const atReset = Date.parse('2026-06-15T04:00:00+08:00');
    expect(trialPeriodKey(beforeReset)).toBe('2026-06-14');
    expect(nextTrialResetAt(beforeReset)).toBe(atReset);
    expect(trialPeriodKey(atReset)).toBe('2026-06-15');
    expect(nextTrialResetAt(atReset)).toBe(Date.parse('2026-06-16T04:00:00+08:00'));
  });
});

describe('AI trial service', () => {
  it('auto-selects trial for new accounts and personal once personal models exist, with strict mode isolation', async () => {
    const { trial } = setup();
    await trial.updateAdminConfig({
      enabled: true,
      presetId: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-platform-trial',
      thinking: 'auto',
      reasoningEffort: 'auto',
      maxTokens: null,
      defaultAccountQuota: 2,
      dailySiteLimit: 10,
      maxAiSeats: 0,
    });

    // New user with no personal models defaults to trial
    const initialView = await trial.getAccountView(alice, false);
    expect(initialView).toMatchObject({
      enabled: true,
      available: true,
      mode: 'trial',
      explicitMode: 'auto',
      accountQuota: 2,
      accountRemaining: 2,
      siteDailyRemaining: 10,
      maxAiSeats: 0,
    });

    const resolvedTrial = await trial.resolveTrialCredentialForAccount(alice, { hasPersonalCredentials: false });
    expect(resolvedTrial.source).toBe('trial');
    expect(resolvedTrial.blockedReason).toBeUndefined();
    expect(resolvedTrial.credentials[0]?.model).toBe('gpt-4.1-mini');
    expect(resolvedTrial.credentials[0]?.apiKey).toBe('sk-platform-trial');
    expect(Object.isFrozen(resolvedTrial.reservation)).toBe(true);
    expect(resolvedTrial.reservation).toEqual({
      accountId: alice, periodKey: '2026-06-15', configVersion: 1, presetId: 'openai',
      presetRevision: 1, aiSeatCount: 0, hasPersonalCredentials: false,
    });

    // Auto mode resolves to personal when the account has personal credentials
    const autoPersonal = await trial.resolveTrialCredentialForAccount(alice, { hasPersonalCredentials: true });
    expect(autoPersonal.source).toBe('personal');
    expect(autoPersonal.credentials).toHaveLength(0);

    // User explicitly switches to trial -> uses trial even though personal models exist
    await trial.setAccountMode(alice, 'trial');
    const explicitTrial = await trial.resolveTrialCredentialForAccount(alice, { hasPersonalCredentials: true });
    expect(explicitTrial.source).toBe('trial');
    expect(explicitTrial.credentials[0]?.apiKey).toBe('sk-platform-trial');

    // Exhaust trial quota -> MUST stay in trial source and report blockedReason (no silent fallback to personal)
    await trial.recordTrialRequest(alice, explicitTrial.periodKey);
    await trial.recordTrialTokens(alice, { inputTokens: 100, cachedTokens: 20, outputTokens: 30 }, explicitTrial.periodKey);
    await trial.recordTrialRequest(alice, explicitTrial.periodKey);
    const blockedTrial = await trial.resolveTrialCredentialForAccount(alice, { hasPersonalCredentials: true });
    expect(blockedTrial.source).toBe('trial');
    expect(blockedTrial.credentials).toHaveLength(0);
    expect(blockedTrial.blockedReason).toBe('account-exhausted');

    // User explicitly switches to personal without personal models (bob) -> MUST NOT fall back to trial
    await trial.setAccountMode(bob, 'personal');
    const explicitPersonalEmpty = await trial.resolveTrialCredentialForAccount(bob, { hasPersonalCredentials: false });
    expect(explicitPersonalEmpty.source).toBe('personal');
    expect(explicitPersonalEmpty.credentials).toHaveLength(0);
  });

  it('refreshes each account at 04:00 without changing its allowance, eligibility or chosen source', async () => {
    const reset = Date.parse('2026-06-16T04:00:00+08:00');
    const { trial, setNow } = setup(reset - 1);
    await trial.updateAdminConfig({
      enabled: true, presetId: 'openai', model: 'gpt-4.1-mini', apiKey: 'sk-platform-trial',
      defaultAccountQuota: 1, dailySiteLimit: 10, maxAiSeats: 0,
    });
    await trial.setAccountMode(alice, 'trial');
    await trial.adjustAccount(alice, { bonusRequests: 1 });
    await trial.recordTrialRequest(alice);
    await trial.recordTrialRequest(alice);
    expect(await trial.getAccountView(alice, true)).toMatchObject({
      accountRemaining: 0, unavailableReason: 'account-exhausted', nextResetAt: reset,
    });
    expect(await trial.getAccountView(bob, false)).toMatchObject({ accountRemaining: 1, available: true });
    await trial.adjustAccount(bob, { disabled: true });

    setNow(reset);
    expect(await trial.getAccountView(alice, true)).toMatchObject({
      mode: 'trial', accountUsed: 0, accountRemaining: 2, available: true, siteDailyUsed: 0,
    });
    const selection = await trial.resolveTrialCredentialForAccount(alice, { hasPersonalCredentials: true });
    expect(selection.credentials).toHaveLength(1);
    expect((await trial.resolveTrialCredentialForAccount(bob)).blockedReason).toBe('account-disabled');
    const overview = await trial.getAdminOverview();
    expect(overview.accounts.find(row => row.accountId === alice)).toMatchObject({ usedRequests: 0, remainingRequests: 2 });
    expect(overview.totals.usedRequests).toBe(2);
    expect(await trial.adjustAccount(alice, { bonusRequests: 2 })).toMatchObject({ usedRequests: 0, remainingRequests: 3 });
    await trial.recordTrialRequest(alice, selection.periodKey);
    expect(await trial.getAccountView(alice, true)).toMatchObject({ accountUsed: 1, accountRemaining: 2, siteDailyUsed: 1 });
  });

  it('enforces daily site limit, maxAiSeats, and admin per-account adjustments', async () => {
    const { trial, setNow } = setup(Date.parse('2026-06-15T23:00:00+08:00'));
    await trial.updateAdminConfig({
      enabled: true,
      presetId: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-platform-trial',
      thinking: 'auto',
      reasoningEffort: 'auto',
      maxTokens: null,
      defaultAccountQuota: 5,
      dailySiteLimit: 2,
      maxAiSeats: 4,
    });

    // Seat limit check
    const tooManySeats = await trial.resolveTrialCredentialForAccount(alice, { aiSeatCount: 5, hasPersonalCredentials: false });
    expect(tooManySeats.blockedReason).toBe('seat-limit');
    expect(tooManySeats.credentials).toHaveLength(0);

    const withinSeats = await trial.resolveTrialCredentialForAccount(alice, { aiSeatCount: 4, hasPersonalCredentials: false });
    expect(withinSeats.blockedReason).toBeUndefined();
    expect(withinSeats.credentials).toHaveLength(1);

    // Hit daily site limit
    await trial.recordTrialRequest(alice, withinSeats.periodKey);
    await trial.recordTrialRequest(alice, withinSeats.periodKey);
    const siteExhausted = await trial.resolveTrialCredentialForAccount(bob, { hasPersonalCredentials: false });
    expect(siteExhausted.blockedReason).toBe('site-daily-exhausted');

    // After 04:00 next day, daily site pool resets
    setNow(Date.parse('2026-06-16T04:00:00+08:00'));
    const nextDay = await trial.resolveTrialCredentialForAccount(bob, { hasPersonalCredentials: false });
    expect(nextDay.blockedReason).toBeUndefined();

    // Admin adds bonus requests and resets used count, then disables account
    const boosted = await trial.adjustAccount(alice, { bonusRequests: 500, resetUsed: true });
    expect(boosted.bonusRequests).toBe(500);
    expect(boosted.usedRequests).toBe(0);
    expect(boosted.effectiveQuota).toBe(505);
    expect(boosted.remainingRequests).toBe(505);

    await trial.adjustAccount(alice, { disabled: true });
    const disabledRes = await trial.resolveTrialCredentialForAccount(alice, { hasPersonalCredentials: false });
    expect(disabledRes.blockedReason).toBe('account-disabled');
    expect(disabledRes.credentials).toHaveLength(0);
  });
});
