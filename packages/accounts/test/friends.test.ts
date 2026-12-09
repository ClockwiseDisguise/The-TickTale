import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createFriendsService } from '../src/friends/friends-service.js';
import type { FriendRequest, FriendshipView } from '../src/friends/friendship.js';
import type { FriendRepository } from '../src/friends/ports.js';
import { createAccountTestKit } from './account-test-kit.js';

function friendStub(requests: FriendRequest[]): FriendRepository {
  return {
    async listIncoming(accountId: AccountId) {
      return requests.filter((request) => request.toId === accountId);
    },
    async listOutgoing(accountId: AccountId) {
      return requests.filter((request) => request.fromId === accountId);
    },
  } as unknown as FriendRepository;
}

function friendshipStub(friendships: FriendshipView[]): FriendRepository {
  return {
    async listFriends(accountId: AccountId) {
      return friendships.filter((friendship) => friendship.accountId === accountId || friendship.friendId === accountId);
    },
    async countFriends() {
      return friendships.length;
    },
  } as unknown as FriendRepository;
}

describe('friend request visibility', () => {
  it('counts only requests with active accounts, exactly matching the incoming list', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const bob = kit.seedAccount({ id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com', displayName: '鲍勃' });
    const carol = kit.seedAccount({
      id: 'account-3' as AccountId, username: 'carol', email: 'carol@gmail.com', displayName: '卡罗', status: 'disabled',
    });
    const requests: FriendRequest[] = [
      { id: 'request-1', fromId: bob.id, toId: alice.id, message: 'hi', createdAt: 1000 },
      { id: 'request-2', fromId: carol.id, toId: alice.id, message: null, createdAt: 2000 },
    ];
    const friends = createFriendsService({
      accounts: kit.repository, friends: friendStub(requests), now: () => 3000, requestId: () => 'request-x',
    });

    expect((await friends.listRequests(alice.id)).incoming.map((entry) => entry.id)).toEqual(['request-1']);
    expect(await friends.countIncomingRequests(alice.id)).toBe(1);
  });

  it('returns zero for a disabled viewer, same as the list', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const disabled = kit.seedAccount({
      id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com', displayName: '鲍勃', status: 'disabled',
    });
    const requests: FriendRequest[] = [
      { id: 'request-1', fromId: 'account-1' as AccountId, toId: disabled.id, message: null, createdAt: 1000 },
    ];
    const friends = createFriendsService({
      accounts: kit.repository, friends: friendStub(requests), now: () => 2000, requestId: () => 'request-x',
    });

    expect((await friends.listRequests(disabled.id)).incoming).toEqual([]);
    expect(await friends.countIncomingRequests(disabled.id)).toBe(0);
  });
});

describe('friend list activity', () => {
  it('carries each friend own last active time, null when never active', async () => {
    const kit = createAccountTestKit();
    const alice = kit.seedAccount();
    const bob = kit.seedAccount({
      id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com', displayName: '鲍勃', lastActiveAt: 4200,
    });
    const carol = kit.seedAccount({
      id: 'account-3' as AccountId, username: 'carol', email: 'carol@gmail.com', displayName: '卡罗',
    });
    const friends = createFriendsService({
      accounts: kit.repository,
      friends: friendshipStub([
        { accountId: alice.id, friendId: bob.id, createdAt: 2000, remark: null },
        { accountId: alice.id, friendId: carol.id, createdAt: 1000, remark: '卡罗' },
      ]),
      now: () => 3000,
      requestId: () => 'request-x',
    });

    const list = await friends.list(alice.id);
    expect(list.friends.map((entry) => [entry.profile.id, entry.lastActiveAt])).toEqual([[bob.id, 4200], [carol.id, null]]);
  });
});
