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
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub(calls) });

    expect((await administration.disable(alice.id)).id).toBe(alice.id);
    expect(kit.accountRows.get(alice.id)?.status).toBe('disabled');
    expect(calls).toEqual([alice.id]);
  });

  it('is idempotent and still removes leftovers on a repeated run', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const calls: AccountId[] = [];
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub(calls) });

    await administration.disable(alice.id);
    await administration.disable(alice.id);
    expect(calls).toEqual([alice.id, alice.id]);
  });

  it('normalizes the username and rejects unknown or invalid input', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const calls: AccountId[] = [];
    const administration = createAccountAdministrationService({ accounts: kit.repository, friends: friendStub(calls) });

    expect((await administration.disableByUsername(' Alice ')).id).toBe(alice.id);
    await expect(administration.disable('missing' as AccountId)).rejects.toMatchObject({ code: 'account-not-found' });
    await expect(administration.disableByUsername('nobody')).rejects.toMatchObject({ code: 'account-not-found' });
    await expect(administration.disableByUsername('not valid!')).rejects.toMatchObject({ code: 'invalid-username' });
    expect(calls).toEqual([alice.id]);
  });
});
