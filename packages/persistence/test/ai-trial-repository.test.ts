import type { AiTrialRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createInMemoryAiTrialRepository, createPostgresAiTrialRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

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
    const repository = createPostgresAiTrialRepository(db);
    expect(await repository.getAccountUsage(alice)).toMatchObject({
      periodKey: null, usedRequests: 250, mode: 'personal', bonusRequests: 10,
    });
    await checkDailyUsage(repository);
  } finally {
    await client.close();
  }
}, 30_000);
