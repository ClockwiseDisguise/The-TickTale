import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createAccountAdministrationService } from '../src/administration.js';
import type { FriendRepository } from '../src/friends/ports.js';
import { createAccountTestKit } from './account-test-kit.js';

function friendStub(calls: AccountId[]): FriendRepository {
  return {
    async deleteRequestsFor(accountId: AccountId) {
      calls.push(accountId);
      return 1;
    },
  } as unknown as FriendRepository;
}

describe('account administration', () => {
  it('disables the account and purges its pending requests', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const calls: AccountId[] = [];
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub(calls), passwords: kit.passwords, sessions: kit.sessions });

    expect((await administration.disable(alice.id)).id).toBe(alice.id);
    expect(kit.accountRows.get(alice.id)?.status).toBe('disabled');
    expect(calls).toEqual([alice.id]);
  });

  it('is idempotent and still removes leftovers on a repeated run', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const calls: AccountId[] = [];
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub(calls), passwords: kit.passwords, sessions: kit.sessions });

    await administration.disable(alice.id);
    await administration.disable(alice.id);
    expect(calls).toEqual([alice.id, alice.id]);
  });

  it('normalizes the username and rejects unknown or invalid input', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const calls: AccountId[] = [];
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub(calls), passwords: kit.passwords, sessions: kit.sessions });

    expect((await administration.disableByUsername(' Alice ')).id).toBe(alice.id);
    await expect(administration.disable('missing' as AccountId)).rejects.toMatchObject({ code: 'account-not-found' });
    await expect(administration.disableByUsername('nobody')).rejects.toMatchObject({ code: 'account-not-found' });
    await expect(administration.disableByUsername('not valid!')).rejects.toMatchObject({ code: 'invalid-username' });
    expect(calls).toEqual([alice.id]);
  });

  it('enables an account idempotently without exposing the password hash', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount({ status: 'disabled' });
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions });

    const first = await administration.enable(alice.id);
    expect(first).toMatchObject({ id: alice.id, status: 'active', role: 'user' });
    expect(first).not.toHaveProperty('passwordHash');
    expect((await administration.enable(alice.id)).status).toBe('active');
    await expect(administration.enable('missing' as AccountId)).rejects.toMatchObject({ code: 'account-not-found' });
  });

  it('lists accounts with filtering, stable ordering and pagination', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount({ id: 'account-1' as AccountId, username: 'alice', email: 'alice@gmail.com', createdAt: 1000 });
    kit.seedAccount({ id: 'account-2' as AccountId, username: 'bob', email: 'bob@qq.com', displayName: '鲍勃', createdAt: 3000, status: 'disabled' });
    kit.seedAccount({ id: 'account-3' as AccountId, username: 'carol', email: 'carol@qq.com', displayName: '爱丽丝二号', createdAt: 2000 });
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions });

    const all = await administration.list();
    expect(all.total).toBe(3);
    expect(all.accounts.map((account) => account.id)).toEqual(['account-2', 'account-3', 'account-1']);
    expect(all.accounts[0]).not.toHaveProperty('passwordHash');

    expect((await administration.list({ status: 'active' })).total).toBe(2);
    expect((await administration.list({ query: '  ALI ' })).accounts.map((account) => account.id)).toEqual(['account-1']);
    expect((await administration.list({ query: 'carol@' })).accounts.map((account) => account.id)).toEqual(['account-3']);
    expect((await administration.list({ query: '爱丽丝' })).accounts.map((account) => account.id)).toEqual(['account-3', 'account-1']);

    const page = await administration.list({ offset: 1, limit: 1 });
    expect(page.total).toBe(3);
    expect(page.accounts.map((account) => account.id)).toEqual(['account-3']);
    await expect(administration.list({ limit: 101 })).rejects.toMatchObject({ code: 'invalid-configuration' });
  });

  it('changes roles by normalized username and rejects unknown accounts', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions });

    expect(await administration.setRoleByUsername(' Alice ', 'admin')).toMatchObject({ id: alice.id, role: 'admin' });
    expect(kit.accountRows.get(alice.id)?.role).toBe('admin');
    expect(kit.accountRows.get(alice.id)?.username).toBe('alice');
    await expect(administration.setRoleByUsername('nobody', 'admin')).rejects.toMatchObject({ code: 'account-not-found' });
  });

  it('reads a single account including disabled ones', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount({ status: 'disabled' });
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions });

    expect(await administration.find(alice.id)).toMatchObject({ id: alice.id, status: 'disabled' });
    expect(await administration.find('missing' as AccountId)).toBeUndefined();
  });

  it('normalizes a new email and rejects duplicates or unsupported providers', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    kit.seedAccount({ id: 'account-2' as AccountId, username: 'bob', email: 'bob@qq.com' });
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions });

    expect(await administration.updateEmail(alice.id, '  Alice.New@Gmail.com ')).toMatchObject({ email: 'alice.new@gmail.com' });
    expect(kit.accountRows.get(alice.id)?.email).toBe('alice.new@gmail.com');
    await expect(administration.updateEmail(alice.id, 'bob@qq.com')).rejects.toMatchObject({ code: 'email-taken' });
    await expect(administration.updateEmail(alice.id, 'alice@unknown.example')).rejects.toMatchObject({ code: 'invalid-email' });
    await expect(administration.updateEmail('missing' as AccountId, 'nobody@gmail.com')).rejects.toMatchObject({ code: 'account-not-found' });
    expect(kit.accountRows.get(alice.id)?.email).toBe('alice.new@gmail.com');
  });

  it('hashes a reset password for active or disabled accounts', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount({ status: 'disabled' });
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions });

    await administration.resetPassword(alice.id, 'a new passphrase');
    const updated = kit.accountRows.get(alice.id);
    expect(updated?.passwordHash).not.toBe(alice.passwordHash);
    expect(await kit.passwords.verify('a new passphrase', updated?.passwordHash)).toBe(true);
    expect(updated?.status).toBe('disabled');
    await expect(administration.resetPassword(alice.id, 'short')).rejects.toMatchObject({ code: 'invalid-password' });
    await expect(administration.resetPassword('missing' as AccountId, 'long enough password'))
      .rejects.toMatchObject({ code: 'account-not-found' });
  });

  it('invalidates the target account sessions after a password reset', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const bob = kit.seedAccount({ id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com' });
    const administration = createAccountAdministrationService({
      accounts: kit.repository, friends: friendStub([]), passwords: kit.passwords, sessions: kit.sessions,
    });
    const aliceSession = await kit.sessions.create(alice.id);
    const bobSession = await kit.sessions.create(bob.id);

    await administration.resetPassword(alice.id, 'a new passphrase');

    expect(await kit.sessions.resolve(aliceSession.token)).toBeUndefined();
    expect(await kit.sessions.resolve(bobSession.token)).toEqual(bobSession.profile);
  });
});
