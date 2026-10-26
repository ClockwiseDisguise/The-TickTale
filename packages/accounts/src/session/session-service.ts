import type { AccountId } from '@ticktale/core';
import { AccountError } from '../errors.js';
import type { AccountRepository, SessionStore, SessionTokens } from '../ports.js';
import { accountProfile } from '../profile.js';
import type { AccountProfile } from '../profile.js';
import { readTime } from '../time.js';
import type { SessionGrant } from './session.js';

export interface SessionServiceDeps {
  readonly accounts: AccountRepository;
  readonly store: SessionStore;
  readonly tokens: SessionTokens;
  readonly now: () => number;
  /** 绝对有效期，单位毫秒；缺省七天。读取会话不续期。 */
  readonly lifetimeMs?: number;
}

export interface SessionService {
  /** 只供可信宿主在验证凭据之后调用；账号 id 本身不是登录凭据。 */
  create(accountId: AccountId): Promise<SessionGrant>;
  /** 无效令牌、过期或账号不可用时返回 undefined；基础设施故障原样上抛。 */
  resolve(token: string): Promise<AccountProfile | undefined>;
  /** 只撤销这一枚令牌；重复退出是空操作，删除失败仍须通知调用方。 */
  revoke(token: string): Promise<void>;
}

/**
 * 服务端会话：高熵令牌交给持有者，仓库只认摘要。每次解析重读账号状态，
 * 停用之后不能靠旧会话继续进入游戏；Cookie 与传输安全由 HTTP 宿主负责。
 */
export function createSessionService(deps: SessionServiceDeps): SessionService {
  const lifetimeMs = deps.lifetimeMs ?? 7 * 24 * 60 * 60 * 1000;
  if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs <= 0) {
    throw new AccountError('invalid-configuration', 'session lifetime must be a positive safe integer in milliseconds');
  }

  return {
    async create(accountId) {
      const account = await deps.accounts.findById(accountId);
      if (!account || account.status !== 'active') {
        throw new AccountError('account-unavailable', 'account is unavailable');
      }
      const createdAt = readTime(deps.now);
      const expiresAt = createdAt + lifetimeMs;
      if (!Number.isSafeInteger(expiresAt)) {
        throw new AccountError('invalid-configuration', 'session expiry exceeds the safe integer range');
      }
      const token = deps.tokens.create();
      if (!isSessionToken(token)) {
        throw new AccountError('invalid-configuration', 'session generator must produce a 32-byte base64url token');
      }
      const stored = await deps.store.insert({
        tokenHash: deps.tokens.digest(token), accountId, createdAt, expiresAt,
      });
      if (!stored) {
        // 生成器重复值也不能覆盖别人的会话；不把令牌原文或摘要放进错误。
        throw new AccountError('session-conflict', 'session token already exists');
      }
      return { token, expiresAt, profile: accountProfile(account) };
    },

    async resolve(token) {
      if (!isSessionToken(token)) return undefined;
      const tokenHash = deps.tokens.digest(token);
      const session = await deps.store.find(tokenHash);
      if (!session) return undefined;
      const account = await deps.accounts.findById(session.accountId);
      // 读完存储再取时间：I/O 跨过到期边界时，不把已过期会话交出去。
      const now = readTime(deps.now);
      if (!account || account.status !== 'active'
        || !Number.isSafeInteger(session.createdAt) || session.createdAt < 0
        || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= session.createdAt
        || session.createdAt > now || session.expiresAt <= now) {
        await deps.store.delete(tokenHash);
        return undefined;
      }
      return accountProfile(account);
    },

    async revoke(token) {
      if (!isSessionToken(token)) return;
      await deps.store.delete(deps.tokens.digest(token));
    },
  };
}

function isSessionToken(value: string): boolean {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
