import { randomUUID } from 'node:crypto';
import {
  createAccountAdministrationService, createAccountService, createFriendsService, createPasswordHasher,
  createSessionService, createSessionTokens,
} from '@ticktale/accounts';
import type {
  AccountAdministrationService, AccountRepository, AccountService, FriendRepository, FriendsService,
  SessionService, SessionStore,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

export interface AccountServices {
  readonly accounts: AccountService;
  readonly sessions: SessionService;
  readonly friends: FriendsService;
  readonly administration: AccountAdministrationService;
}

export interface AccountServiceOptions {
  readonly sessionTtlMs: number;
  readonly now?: () => number;
  readonly accountId?: () => AccountId;
  readonly friendRequestId?: () => string;
}

/** 账号、会话与好友服务共用同一账号仓库；令牌、摘要与申请 id 策略固定在包内。 */
export function createAccountServices(
  repository: AccountRepository,
  friendRepository: FriendRepository,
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
  const friends = createFriendsService({
    accounts: repository,
    friends: friendRepository,
    now,
    requestId: options.friendRequestId ?? (() => randomUUID()),
  });
  const administration = createAccountAdministrationService({ accounts: repository, friends: friendRepository });
  return { accounts, sessions, friends, administration };
}
