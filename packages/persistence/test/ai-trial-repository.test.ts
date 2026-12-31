import type { AiTrialRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { expect, it } from 'vitest';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository,
  createInMemoryAiTrialRepository, createPostgresAiTrialRepository,
} from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateAfter, migrateBefore } from './migration-test-kit.js';

const alice = 'alice' as AccountId;

async function checkDailyUsage(repository: AiTrialRepository) {
  const yesterday = '2026-12-25';
  const today = '2026-12-26';
  const reset = Date.parse('2026-12-26T04:00:00+08:00');
  const tokens = { inputTokens: 10, cachedTokens: 3, outputTokens: 5 };
  await repository.recordRequest(alice, yesterday, reset - 3);
  await repository.recordTokens(alice, yesterday, tokens, reset - 2);
  await repository.recordRequest(alice, yesterday, reset - 1);
  expect(await repository.getAccountUsage(alice)).toMatchObject({ periodKey: yesterday, usedRequests: 2 });

  // 换日后的配置修改不能把昨日用量带到今天。
  await repository.setAccountMode(alice, 'trial', reset);
  await repository.adjustAccount(alice, { bonusRequests: 20 }, reset);
  await repository.recordRequest(alice, today, reset);
  expect(await repository.getAccountUsage(alice)).toMatchObject({
    periodKey: today, usedRequests: 1, mode: 'trial', bonusRequests: 20, ...tokens,
  });

  // 迟到的请求和回执仍计入昨日全站统计，不能覆盖今天的账号计数。
  await repository.recordRequest(alice, yesterday, reset + 1);
  await repository.recordTokens(alice, yesterday, tokens, reset + 2);
  const totals = { inputTokens: 20, cachedTokens: 6, outputTokens: 10 };
  expect(await repository.getAccountUsage(alice)).toMatchObject({ periodKey: today, usedRequests: 1, ...totals });
  const cleared = await repository.adjustAccount(alice, { resetUsed: true }, reset + 3);
  expect(cleared).toMatchObject({ periodKey: today, usedRequests: 0, bonusRequests: 20, ...totals });
  expect(await repository.getDailyUsage(yesterday)).toMatchObject({ usedRequests: 3, ...totals });
  expect(await repository.getDailyUsage(today)).toMatchObject({ usedRequests: 1, inputTokens: 0 });
  expect(await repository.getTotals()).toEqual({ usedRequests: 4, ...totals });
}

it('内存仓库按日记录账号体验次数并保留累计 Token', async () => {
  await checkDailyUsage(createInMemoryAiTrialRepository());
});

it('0044 升级后旧账号的累计次数不占用每日额度，跨日记账保留历史统计', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 44);
    await client.exec(`
      INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
        VALUES ('alice', 'alice', 'alice@example.com', 'Alice', 'hash', 'active', 1);
      INSERT INTO account_ai_trial_usage (account_id, mode, used_requests, bonus_requests, updated_at)
        VALUES ('alice', 'personal', 250, 10, 1);
    `);
    await applyMigration(client, 44);
    await migrateAfter(client, 44);
    const repository = createPostgresAiTrialRepository(db);
    expect(await repository.getAccountUsage(alice)).toMatchObject({
      periodKey: null, usedRequests: 250, mode: 'personal', bonusRequests: 10,
    });
    await checkDailyUsage(repository);
  } finally {
    await client.close();
  }
}, 30_000);

const at = Date.parse('2026-12-26T04:00:00+08:00');
const day = '2026-12-26';
const input = {
  accountId: alice, periodKey: day, configVersion: 1, presetId: 'p', presetRevision: 1,
  aiSeatCount: 1, hasPersonalCredentials: false,
};

async function prepareTrial(
  client: ReturnType<typeof createPgliteDatabase>['client'],
  db: ReturnType<typeof createPgliteDatabase>['db'],
) {
  await migrateBefore(client, 48);
  await client.exec(`
    INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
      VALUES ('alice','alice','alice@example.com','Alice','h','active',1);
    INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at)
      VALUES ('p','P','https://model.example/v1',1,1,1);
    INSERT INTO ai_trial_config (id, enabled, preset_id, model, encrypted_key, default_account_quota, daily_site_limit, updated_at)
      VALUES ('default',true,'p','m','k',1,1,1);
  `);
  return createPostgresAiTrialRepository(db);
}

it('最后一次额度只给一个尝试，回执可重试', async () => {
  const { db, client } = createPgliteDatabase();

  try {
    const r = await prepareTrial(client, db);

    const reserve = (attemptId: string) => r.reserve({ ...input, attemptId }, () => at);

    const ids = [
      crypto.randomUUID(),
      crypto.randomUUID(),
    ];

    const wins = await Promise.all(ids.map(reserve));

    expect(wins.filter(Boolean)).toHaveLength(1);

    const winner = ids[wins.indexOf(true)]!;

    expect(await reserve(winner)).toBe(false);
    expect(await r.dispatch(winner, at)).toBe(true);
    expect(await r.dispatch(winner, at)).toBe(false);

    const usage = {
      inputTokens: 10,
      cachedTokens: 3,
      outputTokens: 5,
    };

    // 第二份账本故意失败，验证第一份也回滚。
    await client.exec(`
      ALTER TABLE ai_trial_daily_usage
      ADD CONSTRAINT fail_tokens CHECK (input_tokens = 0)
    `);

    await expect(
      r.settle(winner, usage, at + 1),
    ).rejects.toThrow();

    expect(
      (await r.getAccountUsage(alice))?.inputTokens,
    ).toBe(0);

    await client.exec(`
      ALTER TABLE ai_trial_daily_usage
      DROP CONSTRAINT fail_tokens
    `);

    await Promise.all([
      r.settle(winner, usage, at + 2),
      r.settle(winner, usage, at + 3),
    ]);

    for (const row of [
      await r.getAccountUsage(alice),
      await r.getDailyUsage(day),
    ]) {
      expect(row).toMatchObject({
        usedRequests: 1,
        ...usage,
      });
    }
  } finally {
    await client.close();
  }
}, 30_000);

it('两个账号竞争全站最后一次额度', async () => {
  const { db, client } = createPgliteDatabase();

  try {
    const r = await prepareTrial(client, db);

    const bob = 'bob' as AccountId;

    await client.exec(`
      INSERT INTO accounts
        (id,username,email,display_name,password_hash,status,created_at)
      VALUES
        ('bob','bob','bob@example.com','Bob','h','active',1);

      UPDATE ai_trial_config
      SET default_account_quota=100,
          daily_site_limit=1
      WHERE id='default';
    `);

    const tryReserve = (accountId: AccountId) => r.reserve({ ...input, attemptId: crypto.randomUUID(), accountId }, () => at);

    const results = await Promise.all([
      tryReserve(alice),
      tryReserve(bob),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);

    expect(await r.getDailyUsage(day)).toMatchObject({
      usedRequests: 1,
    });

    const a = await r.getAccountUsage(alice);
    const b = await r.getAccountUsage(bob);

    expect(
      (a?.usedRequests ?? 0) + (b?.usedRequests ?? 0),
    ).toBe(1);
  } finally {
    await client.close();
  }
}, 30_000);

async function checkTrialLifecycle(r: AiTrialRepository) {
  const config = (await r.getConfig())!;
  const updated = await r.saveConfig({ ...config, dailySiteLimit: 100, maxAiSeats: 2 });
  expect(updated.configVersion).toBe(config.configVersion + 1);
  const attempt = { ...input, configVersion: updated.configVersion, attemptId: 'before-reset' };
  const now = () => at;
  expect(await r.reserve({ ...attempt, configVersion: config.configVersion }, now)).toBe(false);
  expect(await r.reserve({ ...attempt, hasPersonalCredentials: true }, now)).toBe(false);
  expect(await r.reserve({ ...attempt, aiSeatCount: 3 }, now)).toBe(false);
  await r.adjustAccount(alice, { disabled: true }, at);
  expect(await r.reserve(attempt, now)).toBe(false);
  await r.adjustAccount(alice, { disabled: false }, at);
  expect(await r.reserve(attempt, now)).toBe(true);
  expect(await r.reserve({ ...attempt, attemptId: 'extra' }, now)).toBe(false);
  await r.adjustAccount(alice, { resetUsed: true }, at);
  expect(await r.reserve({ ...attempt, attemptId: 'sent' }, now)).toBe(true);
  await r.cancel(attempt.attemptId, at);
  await r.cancel(attempt.attemptId, at);
  expect(await r.dispatch(attempt.attemptId, at)).toBe(false);
  expect(await r.getAccountUsage(alice)).toMatchObject({ usedRequests: 1, resetGeneration: 1 });
  expect(await r.dispatch('sent', at)).toBe(true);
  await r.cancel('sent', at);
  expect(await r.getDailyUsage(day)).toMatchObject({ usedRequests: 1 });

  const tomorrow = at + 86_400_000;
  const late = { ...attempt, periodKey: '2026-12-27', attemptId: 'new-day' };
  expect(await r.reserve(late, () => tomorrow)).toBe(true);
  const tokens = { inputTokens: 20, outputTokens: 2, cachedTokens: 5 };
  await r.settle('sent', tokens, tomorrow);
  await r.settle('sent', tokens, tomorrow);
  expect(await r.getDailyUsage(day)).toMatchObject({ ...tokens, usedRequests: 1 });
  expect(await r.getAccountUsage(alice)).toMatchObject({ ...tokens, usedRequests: 1, periodKey: late.periodKey });
  expect(await r.getDailyUsage(late.periodKey)).toMatchObject({ inputTokens: 0, usedRequests: 1 });
  await r.cancel(late.attemptId, tomorrow);
  expect(await r.getDailyUsage(late.periodKey)).toMatchObject({ usedRequests: 0 });
  expect(await r.reserve(late, () => tomorrow)).toBe(false);
}

it('数据库预占复核配置、资格和锁后时间，重置及换日隔离旧回执', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    const r = await prepareTrial(client, db);
    let reads = 0;
    expect(await r.reserve({ ...input, attemptId: 'old' }, () => reads++ ? at + 86_400_000 : at)).toBe(false);
    await checkTrialLifecycle(r);
  } finally {
    await client.close();
  }
}, 30_000);

it('内存仓储同样隔离重置、跨日回执和并发预占，并拒绝旧预设', async () => {
  const accounts = createInMemoryAccountRepository();
  const presets = createInMemoryAiPresetRepository();
  await accounts.insert({
    id: alice, username: 'alice', email: 'alice@example.com', displayName: 'Alice', passwordHash: 'h',
    sessionEpoch: 0, browserEpoch: 0, browserId: null, avatar: null, avatarVersion: null,
    avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', createdAt: 1, lastActiveAt: null,
    recordsVisibility: 'public', tutorialSeen: true, role: 'user', status: 'active',
  });
  await presets.insert({
    id: 'p', name: 'P', baseUrl: 'https://model.example/v1', revision: 1, createdAt: 1, updatedAt: 1, disabledAt: null,
  });
  const r = createInMemoryAiTrialRepository(accounts, presets);
  await r.saveConfig({
    enabled: true, presetId: 'p', presetRevision: 1, model: 'm', encryptedKey: 'k', maxTokens: null,
    thinking: 'auto', reasoningEffort: 'auto', defaultAccountQuota: 1, dailySiteLimit: 1, maxAiSeats: 0, updatedAt: 1,
  });
  await checkTrialLifecycle(r);
  const reserve = () => r.reserve({
    ...input, attemptId: crypto.randomUUID(), configVersion: 2, periodKey: '2026-12-28',
  }, () => at + 2 * 86_400_000);
  const wins = await Promise.all(Array.from({ length: 20 }, reserve));
  expect(wins.filter(Boolean)).toHaveLength(1);
  await r.adjustAccount(alice, { resetUsed: true }, at + 2 * 86_400_000);
  await presets.patch('p', 1, { cleanup: true }, at);
  expect(await reserve()).toBe(false);
});
