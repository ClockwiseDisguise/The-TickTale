import type { AccountId } from '@ticktale/core';
import type {
  CreateFriendRequestResult, CreateFriendshipResult, FriendRepository,
  FriendRequest, FriendRequestLimits, Friendship,
} from '@ticktale/accounts';

interface StoredFriendship extends Friendship {
  remarkLow: string | null;
  remarkHigh: string | null;
}

const pairOf = (left: AccountId, right: AccountId): readonly [AccountId, AccountId] =>
  left < right ? [left, right] : [right, left];
const pairKey = (left: AccountId, right: AccountId): string => pairOf(left, right).join('\u0000');

/** 单进程内存仓库；判重、计数与写入在同一同步段落内完成。 */
export function createInMemoryFriendRepository(
  accounts?: Pick<ReturnType<typeof import('./account-repository.js').createInMemoryAccountRepository>, 'snapshot'>,
): FriendRepository {
  const friendships = new Map<string, StoredFriendship>();
  const requests = new Map<string, FriendRequest>();
  const requestByPair = new Map<string, string>();

  const countFriends = (accountId: AccountId): number => {
    let count = 0;
    for (const friendship of friendships.values()) {
      if (friendship.accountId === accountId || friendship.friendId === accountId) count += 1;
    }
    return count;
  };
  const countOutgoing = (accountId: AccountId): number =>
    [...requests.values()].filter((request) => request.fromId === accountId).length;
  const countIncoming = (accountId: AccountId): number =>
    [...requests.values()].filter((request) => request.toId === accountId).length;
  const removeRequest = (id: string): void => {
    const request = requests.get(id);
    if (!request) return;
    requests.delete(id);
    requestByPair.delete(pairKey(request.fromId, request.toId));
  };

  function create(left: AccountId, right: AccountId, createdAt: number, limit: number): CreateFriendshipResult {
    const key = pairKey(left, right);
    if (friendships.has(key)) return 'exists';
    if (countFriends(left) >= limit || countFriends(right) >= limit) return 'limit-reached';
    const [accountId, friendId] = pairOf(left, right);
    friendships.set(key, { accountId, friendId, createdAt, remarkLow: null, remarkHigh: null });
    return 'created';
  }

  return {
    async listFriends(accountId) {
      return [...friendships.values()]
        .filter((friendship) => friendship.accountId === accountId || friendship.friendId === accountId)
        .sort((left, right) => right.createdAt - left.createdAt)
        .map((friendship) => ({
          accountId: friendship.accountId, friendId: friendship.friendId, createdAt: friendship.createdAt,
          remark: friendship.accountId === accountId ? friendship.remarkLow : friendship.remarkHigh,
        }));
    },
    async countFriends(accountId) {
      return countFriends(accountId);
    },
    async findFriendship(left, right) {
      const friendship = friendships.get(pairKey(left, right));
      return friendship && { accountId: friendship.accountId, friendId: friendship.friendId, createdAt: friendship.createdAt };
    },
    async createFriendship(left, right, createdAt, limit): Promise<CreateFriendshipResult> {
      return create(left, right, createdAt, limit);
    },
    async deleteFriendship(left, right) {
      return friendships.delete(pairKey(left, right));
    },
    async setRemark(ownerId, friendId, remark) {
      const friendship = friendships.get(pairKey(ownerId, friendId));
      if (!friendship) return false;
      if (friendship.accountId === ownerId) friendship.remarkLow = remark;
      else friendship.remarkHigh = remark;
      return true;
    },

    async relations(accountId, otherIds) {
      const result = new Map<AccountId, 'friend' | 'incoming' | 'outgoing'>();
      for (const otherId of otherIds) {
        if (otherId === accountId) continue;
        if (friendships.has(pairKey(accountId, otherId))) {
          result.set(otherId, 'friend');
          continue;
        }
        const requestId = requestByPair.get(pairKey(accountId, otherId));
        const request = requestId === undefined ? undefined : requests.get(requestId);
        if (request) result.set(otherId, request.fromId === accountId ? 'outgoing' : 'incoming');
      }
      return result;
    },

    async listIncoming(accountId) {
      return [...requests.values()]
        .filter((request) => request.toId === accountId)
        .sort((left, right) => right.createdAt - left.createdAt)
        .map((request) => ({ ...request }));
    },
    async listOutgoing(accountId) {
      return [...requests.values()]
        .filter((request) => request.fromId === accountId)
        .sort((left, right) => right.createdAt - left.createdAt)
        .map((request) => ({ ...request }));
    },
    async deleteRequestsFor(accountId) {
      let removed = 0;
      for (const [requestId, request] of requests) {
        if (request.fromId !== accountId && request.toId !== accountId) continue;
        requests.delete(requestId);
        requestByPair.delete(pairKey(request.fromId, request.toId));
        removed += 1;
      }
      return removed;
    },
    async findRequest(id) {
      const request = requests.get(id);
      return request && { ...request };
    },
    async createRequest(request, limits: FriendRequestLimits): Promise<CreateFriendRequestResult> {
      const key = pairKey(request.fromId, request.toId);
      if (friendships.has(key)) return 'already-friends';
      if (requestByPair.has(key)) return 'exists';
      if (countOutgoing(request.fromId) >= limits.outgoing) return 'outgoing-limit-reached';
      if (countIncoming(request.toId) >= limits.incoming) return 'incoming-limit-reached';
      requests.set(request.id, { ...request });
      requestByPair.set(key, request.id);
      return 'created';
    },
    async acceptRequest(requestId, toId, at, limit) {
      const pending = requests.get(requestId);
      if (!pending || pending.toId !== toId) return { status: 'not-found' };
      if (!accounts) throw new Error('account snapshots required for accepting friend requests');
      const requester = accounts.snapshot(pending.fromId);
      if (requester?.status !== 'active' || accounts.snapshot(toId)?.status !== 'active') {
        return { status: 'account-not-found' };
      }
      const status = create(pending.fromId, toId, at, limit);
      if (status === 'limit-reached') return { status };
      removeRequest(requestId);
      return status === 'created' ? { status, requester } : { status };
    },
    async declineRequest(requestId, acceptorId) {
      const request = requests.get(requestId);
      if (!request || request.toId !== acceptorId) return undefined;
      removeRequest(requestId);
      return { ...request };
    },
    async cancelRequest(requestId, requesterId) {
      const request = requests.get(requestId);
      if (!request || request.fromId !== requesterId) return undefined;
      removeRequest(requestId);
      return { ...request };
    },
  };
}
