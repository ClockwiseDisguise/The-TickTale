import type { AccountId } from '@ticktale/core';
import { AccountError } from './errors.js';
import type { FriendRepository } from './friends/ports.js';
import { normalizeUsername } from './policies/registration.js';
import type { AccountRepository } from './ports.js';
import { accountProfile } from './profile.js';
import type { AccountProfile } from './profile.js';

export interface AccountAdministrationDeps {
  readonly accounts: AccountRepository;
  readonly friends: FriendRepository;
}

/** 管理员用例：不接收 HTTP 对象，入口由宿主限制为运维命令。 */
export interface AccountAdministrationService {
  /** 停用账号并清空其双向待处理好友申请；重复调用幂等，账号不存在抛 account-not-found。 */
  disable(accountId: AccountId): Promise<AccountProfile>;
  disableByUsername(username: string): Promise<AccountProfile>;
}

export function createAccountAdministrationService(deps: AccountAdministrationDeps): AccountAdministrationService {
  async function disableById(accountId: AccountId): Promise<AccountProfile> {
    const account = await deps.accounts.disable(accountId);
    if (!account) throw new AccountError('account-not-found', 'account does not exist');
    // 先置为 disabled 再清申请：sendRequest 会拒绝已停用账号，清理期间不会有新申请插进来。
    await deps.friends.deleteRequestsFor(accountId);
    return accountProfile(account);
  }

  return {
    disable: disableById,
    async disableByUsername(username) {
      const account = await deps.accounts.findByUsername(normalizeUsername(username));
      if (!account) throw new AccountError('account-not-found', 'account does not exist');
      return disableById(account.id);
    },
  };
}
