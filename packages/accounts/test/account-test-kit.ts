import type { AccountId } from '@ticktale/core';
import type { Account } from '../src/account.js';
import { createAccountService } from '../src/account-service.js';
import { createPasswordHasher } from '../src/auth/password.js';
import { createSessionTokens } from '../src/auth/token.js';
import type { AccountRepository, SessionStore } from '../src/ports.js';
import { createSessionService } from '../src/session/session-service.js';
import type { SessionRecord } from '../src/session/session.js';

export const password = 'a long passphrase 🔔';
export const accountId = 'account-1' as AccountId;

/** 仓库替身只放测试侧；复制读写值并执行原子判重，遵守真实适配器的端口契约。 */
export function createAccountTestKit() {
  const accountRows = new Map<AccountId, Account>();
  const sessionRows = new Map<string, SessionRecord>();
  const clock = { time: 1000 };
  let sequence = 0;
  const repository: AccountRepository = {
    async findById(id) {
      const record = accountRows.get(id);
      return record && { ...record };
    },
    async findByUsername(username) {
      const record = [...accountRows.values()].find((account) => account.username === username);
      return record && { ...record };
    },
    async findMany(ids) {
      const rows: Account[] = [];
      for (const id of new Set(ids)) {
        const record = accountRows.get(id);
        if (record) rows.push({ ...record });
      }
      return rows;
    },
    async search(query, { excludeId, limit }) {
      const needle = query.toLowerCase();
      return [...accountRows.values()]
        .filter((account) => account.status === 'active' && account.id !== excludeId
          && (account.username.startsWith(needle) || account.displayName.toLowerCase().includes(needle)))
        .sort((left, right) => left.username.localeCompare(right.username))
        .slice(0, limit)
        .map((account) => ({ ...account }));
    },
    async list({ query, status, offset, limit }) {
      const needle = query?.trim().toLowerCase();
      const matches = [...accountRows.values()].filter((account) => (status === undefined || account.status === status)
        && (!needle || account.username.startsWith(needle) || account.email.startsWith(needle)
          || account.displayName.toLowerCase().includes(needle)));
      matches.sort((left, right) => right.createdAt - left.createdAt
        || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return { accounts: matches.slice(offset, offset + limit).map((account) => ({ ...account })), total: matches.length };
    },
    async insert(account) {
      if ([...accountRows.values()].some((record) => record.username === account.username)) return 'username-taken';
      if ([...accountRows.values()].some((record) => record.email === account.email)) return 'email-taken';
      if (accountRows.has(account.id)) throw new Error('account id collision');
      accountRows.set(account.id, { ...account });
      return 'inserted';
    },
    async updateDisplayName(id, displayName) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, displayName };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateAvatar(id, avatar, avatarVersion) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, avatar, avatarVersion };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateRecordsVisibility(id, visibility) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, recordsVisibility: visibility };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateEmail(id, email) {
      const record = accountRows.get(id);
      if (!record) return { status: 'not-found' };
      if ([...accountRows.values()].some((candidate) => candidate.email === email && candidate.id !== id)) {
        return { status: 'email-taken' };
      }
      const updated = { ...record, email };
      accountRows.set(id, updated);
      return { status: 'updated', account: { ...updated } };
    },
    async updatePasswordHash(id, passwordHash) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, passwordHash };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async disable(id) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, status: 'disabled' as const };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async enable(id) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, status: 'active' as const };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async setRole(id, role) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, role };
      accountRows.set(id, updated);
      return { ...updated };
    },
  };
  const store: SessionStore = {
    async find(tokenHash) {
      const record = sessionRows.get(tokenHash);
      return record && { ...record };
    },
    async insert(session) {
      if (sessionRows.has(session.tokenHash)) return false;
      sessionRows.set(session.tokenHash, { ...session });
      return true;
    },
    async delete(tokenHash) {
      sessionRows.delete(tokenHash);
    },
    async deleteByAccount(id) {
      for (const [tokenHash, record] of sessionRows) {
        if (record.accountId === id) sessionRows.delete(tokenHash);
      }
    },
  };
  const passwords = createPasswordHasher();
  const tokens = createSessionTokens();
  const sessionDeps = { accounts: repository, store, tokens, now: () => clock.time, lifetimeMs: 5000 };
  const sessions = createSessionService(sessionDeps);
  const accountDeps = {
    repository,
    passwords,
    sessions,
    now: () => clock.time,
    accountId: () => `account-${++sequence}` as AccountId,
  };
  const accounts = createAccountService(accountDeps);

  return {
    accounts, sessions, repository, store, passwords, tokens, clock,
    accountRows, sessionRows, accountDeps, sessionDeps,
    /** 会话测试不验证密码；认证测试经真实 register 建号，不用此桩摘要。 */
    seedAccount(overrides: Partial<Account> = {}) {
      const record: Account = {
        id: accountId,
        username: 'alice',
        email: 'alice@gmail.com',
        displayName: '爱丽丝',
        avatar: null,
        avatarVersion: null,
        recordsVisibility: 'public',
        passwordHash: 'unused-by-session-tests',
        status: 'active',
        role: 'user',
        createdAt: 1000,
        ...overrides,
      };
      accountRows.set(record.id, record);
      return record;
    },
  };
}
