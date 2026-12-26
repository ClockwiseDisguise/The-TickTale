import { expect, it } from 'vitest';
import { createAccountAdministrationService } from '../src/administration.js';
import type { FriendRepository } from '../src/friends/ports.js';
import { createAccountTestKit, password } from './account-test-kit.js';

const newPassword = 'a different long passphrase';
function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

it.each(['password verification', 'session insertion'] as const)('rejects an old-password login held during %s across a reset', async boundary => {
  const kit = createAccountTestKit();
  const account = await kit.accounts.register({ username: 'alice', email: 'alice@gmail.com', displayName: 'Alice', password, admission: { pluginId: 'open', credentials: {} } });
  const administration = createAccountAdministrationService({ accounts: kit.repository, passwords: kit.passwords, sessions: kit.sessions, friends: {} as FriendRepository });
  const entered = gate(), resume = gate();
  if (boundary === 'password verification') {
    const verify = kit.passwords.verify;
    kit.passwords.verify = async (...args) => {
      kit.passwords.verify = verify;
      const valid = await verify(...args);
      entered.release(); await resume.promise;
      return valid;
    };
  } else {
    const insert = kit.store.insert;
    kit.store.insert = async record => {
      kit.store.insert = insert;
      entered.release(); await resume.promise;
      return insert(record);
    };
  }
  const pending = kit.accounts.login({ username: 'alice', password, browserId: 'old-browser-000000' });
  const rejected = expect(pending).rejects.toMatchObject({ code: 'invalid-credentials' });
  await entered.promise;
  await administration.resetPassword(account.id, newPassword);
  const current = await kit.accounts.login({ username: 'alice', password: newPassword, browserId: 'new-browser-000000' });
  resume.release();
  await rejected;
  expect(await kit.sessions.resolve(current.token)).toEqual(current.profile);
  expect(await kit.sessions.wasReplaced(current.token)).toBe(false);
  expect(kit.sessionRows.size).toBe(1);
});

it('does not publish a revoked pending session when its final account read returns a stale snapshot', async () => {
  const kit = createAccountTestKit();
  const account = await kit.accounts.register({ username: 'alice', email: 'alice@gmail.com', displayName: 'Alice', password, admission: { pluginId: 'open', credentials: {} } });
  const administration = createAccountAdministrationService({ accounts: kit.repository, passwords: kit.passwords, sessions: kit.sessions, friends: {} as FriendRepository });
  const entered = gate(), resume = gate();
  const find = kit.repository.findById;
  let reads = 0;
  kit.repository.findById = async id => {
    const snapshot = await find(id);
    if (++reads === 2) { entered.release(); await resume.promise; }
    return snapshot;
  };
  const pending = kit.accounts.login({ username: 'alice', password, browserId: 'old-browser-000000' });
  const rejected = expect(pending).rejects.toMatchObject({ code: 'invalid-credentials' });
  await entered.promise;
  await administration.resetPassword(account.id, newPassword);
  const current = await kit.accounts.login({ username: 'alice', password: newPassword, browserId: 'new-browser-000000' });
  resume.release();
  await rejected;
  expect(await kit.sessions.resolve(current.token)).toEqual(current.profile);
  expect(await kit.sessions.wasReplaced(current.token)).toBe(false);
  expect(kit.sessionRows.size).toBe(1);
});
