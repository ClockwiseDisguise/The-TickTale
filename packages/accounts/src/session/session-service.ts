import type { AccountId } from '@ticktale/core';
import { AccountError } from '../errors.js';
import type { AccountRepository, SessionStore, SessionTokens } from '../ports.js';
import { accountProfile } from '../profile.js';
import type { AccountProfile } from '../profile.js';
import { readTime } from '../time.js';
import type { SessionGrant } from './session.js';

export const DEFAULT_SESSION_TTL_MS = 30 * 86_400_000;

export interface SessionServiceDeps {
  readonly accounts: AccountRepository;
  readonly store: SessionStore;
  readonly tokens: SessionTokens;
  readonly now: () => number;
  /** 绝对有效期，单位毫秒。读取会话不续期。 */
  readonly lifetimeMs?: number;
}

export interface SessionCreateOptions {
  /** 本次登录实际验证的摘要，仅供服务端内部校验，不写入会话或返回给客户端。 */
  readonly expectedPasswordHash?: string;
  readonly expectedSessionEpoch?: number;
  /**
   * 同一浏览器标签页组共享的稳定标识。提供时，最新登录的浏览器会顶替
   * 其他浏览器的旧会话；同一 browserId 的多个会话（多标签页）继续有效。
   * 不提供时保持原有“多会话并存”语义。
   */
  readonly browserId?: string;
}

/**
 * 最近活跃时间的写入间隔。好友列表按十分钟窗口判在线，写入必须比窗口密得多，
 * 否则持续活跃的账号会被读成离线。
 */
export const ACTIVITY_WRITE_INTERVAL_MS = 120_000;

export interface SessionService {
  /** 只供可信宿主在验证凭据之后调用；账号 id 本身不是登录凭据。 */
  create(accountId: AccountId, options?: SessionCreateOptions): Promise<SessionGrant>;
  /**
   * 无效令牌、过期、被其他浏览器顶替或账号不可用时返回 undefined；基础设施故障原样上抛。
   * 解析成功即按 ACTIVITY_WRITE_INTERVAL_MS 节流记录最近活跃时间，不续期会话。
   */
  resolve(token: string): Promise<AccountProfile | undefined>;
  /** 只撤销这一枚令牌；重复退出是空操作，删除失败仍须通知调用方。 */
  revoke(token: string): Promise<void>;
  /** 先持久化撤销代次，再清理旧令牌。 */
  revokeAll(accountId: AccountId): Promise<void>;
  purgeBefore(accountId: AccountId, epoch: number): Promise<void>;
  /** 仅在账号代次仍有效时区分浏览器顶替和普通失效。 */
  wasReplaced(token: string): Promise<boolean>;
}

/**
 * 服务端会话：高熵令牌交给持有者，仓库只认摘要。每次解析重读账号状态，
 * 停用之后不能靠旧会话继续进入游戏；Cookie 与传输安全由 HTTP 宿主负责。
 */
export function createSessionService(deps: SessionServiceDeps): SessionService {
  const lifetimeMs = deps.lifetimeMs ?? DEFAULT_SESSION_TTL_MS;
  if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs <= 0) {
    throw new AccountError('invalid-configuration', 'session lifetime must be a positive safe integer in milliseconds');
  }
  const activityWrites = new Map<AccountId, number>();
  const touchActivity = async (accountId: AccountId, at: number): Promise<void> => {
    const written = activityWrites.get(accountId);
    if (written !== undefined && at - written < ACTIVITY_WRITE_INTERVAL_MS) return;
    activityWrites.set(accountId, at);
    await deps.accounts.touchLastActive(accountId, at);
  };

  return {
    async create(accountId, options) {
      const browserId = options?.browserId;
      if (browserId !== undefined && !isBrowserId(browserId)) {
        throw new AccountError('invalid-configuration', 'browser id must be 16 to 128 URL-safe characters');
      }
      const account = await deps.accounts.findById(accountId);
      if (!account || account.status !== 'active'
        || options?.expectedPasswordHash !== undefined && account.passwordHash !== options.expectedPasswordHash
        || options?.expectedSessionEpoch !== undefined && account.sessionEpoch !== options.expectedSessionEpoch) {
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
      const tokenHash = deps.tokens.digest(token);
      const browserEpoch = browserId === undefined ? null
        : account.browserId === browserId ? account.browserEpoch : account.browserEpoch + 1;
      if (browserEpoch !== null && !Number.isSafeInteger(browserEpoch)) {
        throw new AccountError('invalid-configuration', 'browser epoch exhausted');
      }
      const stored = await deps.store.insert({
        tokenHash, accountId, createdAt, expiresAt,
        sessionEpoch: account.sessionEpoch, browserId: browserId ?? null, browserEpoch,
      });
      if (!stored) {
        // 生成器重复值也不能覆盖别人的会话；不把令牌原文或摘要放进错误。
        throw new AccountError('session-conflict', 'session token already exists');
      }
      // 插入失败不顶替已登录的浏览器。复查之后仍可能收到旧快照，最终由仓库条件提交。
      try {
        const current = await deps.accounts.findById(accountId);
        if (!current || current.status !== 'active' || current.passwordHash !== account.passwordHash
          || current.sessionEpoch !== account.sessionEpoch) {
          throw new AccountError('account-unavailable', 'account is unavailable');
        }
        const committed = await deps.accounts.commitSession({
          accountId, expectedPasswordHash: account.passwordHash, sessionEpoch: account.sessionEpoch,
          observedBrowserEpoch: account.browserEpoch, browserId: browserId ?? null, browserEpoch,
        });
        if (!committed) throw new AccountError('account-unavailable', 'account is unavailable');
        return { token, expiresAt, profile: accountProfile(committed) };
      } catch (error) {
        await deps.store.delete(tokenHash);
        throw error;
      }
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
        || !Number.isSafeInteger(session.sessionEpoch) || session.sessionEpoch < 0 || session.sessionEpoch !== account.sessionEpoch
        || !Number.isSafeInteger(session.createdAt) || session.createdAt < 0
        || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= session.createdAt
        || session.createdAt > now || session.expiresAt <= now) {
        await deps.store.delete(tokenHash);
        return undefined;
      }
      // 保留被顶替的令牌以提供明确提示。无 browserId 的登录独立于浏览器代次。
      if (session.browserEpoch === null ? session.browserId !== null
        : session.browserEpoch !== account.browserEpoch || session.browserId !== account.browserId) return undefined;
      await touchActivity(account.id, now);
      return accountProfile(account);
    },

    async revoke(token) {
      if (!isSessionToken(token)) return;
      const tokenHash = deps.tokens.digest(token);
      await deps.store.delete(tokenHash);
    },

    async revokeAll(accountId) {
      const account = await deps.accounts.bumpSessionEpoch(accountId);
      if (account) await deps.store.deleteByAccount(accountId, account.sessionEpoch);
    },

    purgeBefore: (accountId, epoch) => deps.store.deleteByAccount(accountId, epoch),

    async wasReplaced(token) {
      if (!isSessionToken(token)) return false;
      const session = await deps.store.find(deps.tokens.digest(token));
      if (!session || session.browserEpoch === null) return false;
      const account = await deps.accounts.findById(session.accountId);
      return !!account && account.status === 'active' && account.sessionEpoch === session.sessionEpoch
        && session.expiresAt > readTime(deps.now)
        && (session.browserEpoch !== account.browserEpoch || session.browserId !== account.browserId);
    },
  };
}

function isSessionToken(value: string): boolean {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function isBrowserId(value: string): boolean {
  return /^[A-Za-z0-9_-]{16,128}$/.test(value);
}
