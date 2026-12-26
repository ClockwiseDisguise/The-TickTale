import type { AccountId } from '@ticktale/core';
import type { AccountRole, AccountStatus } from './account.js';
import { AccountError } from './errors.js';
import type { FriendRepository } from './friends/ports.js';
import { normalizeEmail } from './policies/email.js';
import { normalizeUsername, validatePassword } from './policies/registration.js';
import type { AccountRepository, PasswordHasher } from './ports.js';
import { adminAccountProfile } from './profile.js';
import type { AdminAccountProfile } from './profile.js';
import type { SessionService } from './session/session-service.js';

export interface AccountAdministrationDeps {
  readonly accounts: AccountRepository;
  readonly friends: FriendRepository;
  readonly passwords: PasswordHasher;
  readonly sessions: SessionService;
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
  /** 管理端读取单个账号（含停用）；不存在返回 undefined。 */
  find(accountId: AccountId): Promise<AdminAccountProfile | undefined>;
  /** 批量读取账号（含停用）；供管理记录展示参与者名称，不产生逐行查询。 */
  findMany(accountIds: readonly AccountId[]): Promise<readonly AdminAccountProfile[]>;
  /** 分页列出全部账号（含停用）；投影不含密码摘要。 */
  list(input?: AccountListInput): Promise<AdminAccountListPage>;
  /** 只改角色；账号不存在抛 account-not-found。 */
  setRoleByUsername(username: string, role: AccountRole): Promise<AdminAccountProfile>;
  /** 改邮箱；邮箱格式不合规抛 invalid-email，被其他账号占用抛 email-taken。 */
  updateEmail(accountId: AccountId, email: string): Promise<AdminAccountProfile>;
  /**
   * 直接写入新密码并撤销该账号全部会话；强度不足抛 invalid-password，
   * 账号不存在抛 account-not-found。撤销失败时密码已更新，错误仍上抛。
   */
  resetPassword(accountId: AccountId, password: string): Promise<AdminAccountProfile>;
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
    await Promise.all([
      deps.friends.deleteRequestsFor(accountId),
      deps.sessions.purgeBefore(accountId, account.sessionEpoch),
    ]);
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
    async find(accountId) {
      const account = await deps.accounts.findById(accountId);
      return account && adminAccountProfile(account);
    },
    async findMany(accountIds) {
      return (await deps.accounts.findMany([...new Set(accountIds)])).map(adminAccountProfile);
    },
    async list(input = {}) {
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AccountError('invalid-request', 'invalid account list range');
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
    async updateEmail(accountId, email) {
      const result = await deps.accounts.updateEmail(accountId, normalizeEmail(email));
      if (result.status === 'not-found') throw new AccountError('account-not-found', 'account does not exist');
      if (result.status === 'email-taken') throw new AccountError('email-taken', 'email is already registered');
      return adminAccountProfile(result.account);
    },
    async resetPassword(accountId, password) {
      // 先确认账号存在，避免为不存在的账号白算一次 Argon2id。
      if (!(await deps.accounts.findById(accountId))) {
        throw new AccountError('account-not-found', 'account does not exist');
      }
      validatePassword(password);
      const updated = await deps.accounts.updatePasswordHash(accountId, await deps.passwords.hash(password));
      if (!updated) throw new AccountError('account-not-found', 'account does not exist');
      // 旧密码签发的会话不能在新密码生效后继续使用。
      await deps.sessions.purgeBefore(accountId, updated.sessionEpoch);
      return adminAccountProfile(updated);
    },
  };
}
