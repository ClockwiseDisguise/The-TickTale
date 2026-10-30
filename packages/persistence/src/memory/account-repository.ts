import type { Account, AccountRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

/** Process-local demo storage; the production password/session services are unchanged. */
export function createInMemoryAccountRepository(): AccountRepository {
  const accounts = new Map<AccountId, Account>();
  const usernames = new Map<string, AccountId>();
  return {
    async findById(id) { const value = accounts.get(id); return value ? { ...value } : undefined; },
    async findByUsername(username) { const id = usernames.get(username); const value = id ? accounts.get(id) : undefined; return value ? { ...value } : undefined; },
    async insert(account) {
      if (accounts.has(account.id)) throw new Error('Account id conflict');
      if (usernames.has(account.username)) return false;
      accounts.set(account.id, { ...account }); usernames.set(account.username, account.id); return true;
    },
    async updateDisplayName(id, displayName) {
      const account = accounts.get(id);
      if (!account || account.status !== 'active') return undefined;
      const changed = { ...account, displayName }; accounts.set(id, changed); return { ...changed };
    },
  };
}
