import type { AccountId } from '@ticktale/core';
import type { AccountRole, AccountStatus } from './account.js';
import { AccountError } from './errors.js';
import type { FriendRepository } from './friends/ports.js';
import { normalizeUsername } from './policies/registration.js';
import type { AccountRepository } from './ports.js';
import { adminAccountProfile } from './profile.js';
import type { AdminAccountProfile } from './profile.js';

export interface AccountAdministrationDeps {
  readonly accounts: AccountRepository;
  readonly friends: FriendRepository;
}

export interface AccountListInput {
  readonly query?: string;
  readonly status?: AccountStatus;
  readonly offset?: number;
  readonly limit?: number;
}

export interface AdminAccountListPage {
  readonly accounts: readonly AdminAccountProfile[];
  readonly total: number;
}

/** 管理员用例：不接收 HTTP 对象，入口由宿主鉴权后调用。 */
export interface AccountAdministrationService {
  /** 停用账号并清空其双向待处理好友申请；重复调用幂等，账号不存在抛 account-not-found。 */
  disable(accountId: AccountId): Promise<AdminAccountProfile>;
  disableByUsername(username: string): Promise<AdminAccountProfile>;
  /** 恢复账号；重复调用幂等，账号不存在抛 account-not-found。 */
  enable(accountId: AccountId): Promise<AdminAccountProfile>;
  /** 分页列出全部账号（含停用）；投影不含密码摘要。 */
  list(input?: AccountListInput): Promise<AdminAccountListPage>;
  /** 只改角色；账号不存在抛 account-not-found。 */
  setRoleByUsername(username: string, role: AccountRole): Promise<AdminAccountProfile>;
}

export function createAccountAdministrationService(deps: AccountAdministrationDeps): AccountAdministrationService {
  async function enableById(accountId: AccountId): Promise<AdminAccountProfile> {
    const account = await deps.accounts.enable(accountId);
    if (!account) throw new AccountError('account-not-found', 'account does not exist');
    return adminAccountProfile(account);
  }

  async function disableById(accountId: AccountId): Promise<AdminAccountProfile> {
    const account = await deps.accounts.disable(accountId);
    if (!account) throw new AccountError('account-not-found', 'account does not exist');
    // 先置为 disabled 再清申请：sendRequest 会拒绝已停用账号，清理期间不会有新申请插进来。
    await deps.friends.deleteRequestsFor(accountId);
    return adminAccountProfile(account);
  }

  return {
    disable: disableById,
    async disableByUsername(username) {
      const account = await deps.accounts.findByUsername(normalizeUsername(username));
      if (!account) throw new AccountError('account-not-found', 'account does not exist');
      return disableById(account.id);
    },
    enable: enableById,
    async list(input = {}) {
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AccountError('invalid-configuration', 'invalid account list range');
      }
      const query = input.query?.trim() || undefined;
      const page = await deps.accounts.list({ ...(query ? { query } : {}), ...(input.status ? { status: input.status } : {}), offset, limit });
      return { accounts: page.accounts.map(adminAccountProfile), total: page.total };
    },
    async setRoleByUsername(username, role) {
      const account = await deps.accounts.findByUsername(normalizeUsername(username));
      if (!account) throw new AccountError('account-not-found', 'account does not exist');
      const updated = await deps.accounts.setRole(account.id, role);
      if (!updated) throw new AccountError('account-not-found', 'account does not exist');
      return adminAccountProfile(updated);
    },
  };
}
