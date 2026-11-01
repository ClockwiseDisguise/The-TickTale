import { randomUUID } from 'node:crypto';
import {
  createAccountService, createPasswordHasher, createSessionService, createSessionTokens,
} from '@ticktale/accounts';
import type { AccountRepository, AccountService, SessionService, SessionStore } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

export interface AccountServices {
  readonly accounts: AccountService;
  readonly sessions: SessionService;
}

export interface AccountServiceOptions {
  readonly sessionTtlMs: number;
  readonly now?: () => number;
  readonly accountId?: () => AccountId;
}

/** 账号与会话服务共用同一仓库；令牌与摘要策略固定在 accounts 包内。 */
export function createAccountServices(
  repository: AccountRepository,
  store: SessionStore,
  options: AccountServiceOptions,
): AccountServices {
  const now = options.now ?? Date.now;
  const sessions = createSessionService({
    accounts: repository,
    store,
    tokens: createSessionTokens(),
    now,
    lifetimeMs: options.sessionTtlMs,
  });
  const accounts = createAccountService({
    repository,
    sessions,
    passwords: createPasswordHasher(),
    now,
    accountId: options.accountId ?? (() => randomUUID() as AccountId),
  });
  return { accounts, sessions };
}
