import type { AccountId } from '@ticktale/core';
import type { Account } from '../account.js';
import { AccountError } from '../errors.js';
import type { AccountRepository } from '../ports.js';
import { publicAccountProfile } from '../profile.js';
import { readTime } from '../time.js';
import {
  MAX_FRIENDS, MAX_INCOMING_FRIEND_REQUESTS, MAX_OUTGOING_FRIEND_REQUESTS,
} from './friendship.js';
import type {
  FriendEntry, FriendList, FriendRequest, FriendRequestEntry, FriendRequestList,
  FriendSearchResult,
} from './friendship.js';
import {
  normalizeFriendRemark, normalizeFriendRequestMessage, normalizeFriendSearchQuery,
} from './policies.js';
import type { FriendRepository } from './ports.js';

export const FRIEND_SEARCH_LIMIT = 20;

export interface FriendsServiceDeps {
  readonly accounts: AccountRepository;
  readonly friends: FriendRepository;
  readonly now: () => number;
  /** 申请 id 在 accounts 边界诞生；宿主可接 randomUUID。 */
  readonly requestId: () => string;
}

export interface FriendsService {
  /** 搜索 active 账号；结果含查看者与对方的关系，直接决定按钮状态。 */
  search(viewerId: AccountId, query: string, limit?: number): Promise<readonly FriendSearchResult[]>;
  list(viewerId: AccountId): Promise<FriendList>;
  listRequests(viewerId: AccountId): Promise<FriendRequestList>;
  /** 红点计数与 listRequests 的 incoming 同口径：只数双方都 active 的申请。 */
  countIncomingRequests(viewerId: AccountId): Promise<number>;
  sendRequest(viewerId: AccountId, targetId: AccountId, message?: string): Promise<FriendRequestEntry>;
  /** 只有接收者能接受；关系由仓库原子裁决上限与唯一性，成功后再消费申请。 */
  acceptRequest(viewerId: AccountId, requestId: string): Promise<FriendEntry>;
  declineRequest(viewerId: AccountId, requestId: string): Promise<{ readonly requestId: string; readonly fromId: AccountId }>;
  /** 撤销自己发出的待处理申请。 */
  cancelRequest(viewerId: AccountId, requestId: string): Promise<{ readonly requestId: string; readonly toId: AccountId }>;
  removeFriend(viewerId: AccountId, friendId: AccountId): Promise<void>;
  /** 设置查看者私有备注；留空清除。非好友抛 not-friends。 */
  setRemark(viewerId: AccountId, friendId: AccountId, remark: string | null): Promise<{ readonly accountId: AccountId; readonly remark: string | null }>;
  areFriends(left: AccountId, right: AccountId): Promise<boolean>;
}

/**
 * 好友用例层。账号搜索、申请、关系与上限都在这里裁决；身份由宿主传入，
 * 不接收 HTTP 对象。仓库负责唯一约束与上限的原子性。
 */
export function createFriendsService(deps: FriendsServiceDeps): FriendsService {
  const loadAccounts = async (ids: readonly AccountId[]): Promise<ReadonlyMap<AccountId, Account>> => {
    const unique = [...new Set(ids)];
    const rows = unique.length ? await deps.accounts.findMany(unique) : [];
    return new Map(rows.filter((account) => account.status === 'active').map((account) => [account.id, account]));
  };
  const toEntry = (
    accounts: ReadonlyMap<AccountId, Account>,
    request: FriendRequest,
  ): FriendRequestEntry | undefined => {
    const from = accounts.get(request.fromId);
    const to = accounts.get(request.toId);
    if (!from || !to) return undefined;
    return {
      id: request.id, from: publicAccountProfile(from), to: publicAccountProfile(to),
      message: request.message, createdAt: request.createdAt,
    };
  };

  return {
    async search(viewerId, query, limit = FRIEND_SEARCH_LIMIT) {
      const normalized = normalizeFriendSearchQuery(query);
      const bounded = Math.max(1, Math.min(FRIEND_SEARCH_LIMIT, Math.trunc(limit)));
      const accounts = await deps.accounts.search(normalized, { excludeId: viewerId, limit: bounded });
      const relations = await deps.friends.relations(viewerId, accounts.map((account) => account.id));
      return accounts.map((account): FriendSearchResult => ({
        profile: publicAccountProfile(account),
        relation: relations.get(account.id) ?? 'none',
      }));
    },

    async list(viewerId) {
      const [friendships, total] = await Promise.all([
        deps.friends.listFriends(viewerId),
        deps.friends.countFriends(viewerId),
      ]);
      const accounts = await loadAccounts(friendships.map((friendship) =>
        friendship.accountId === viewerId ? friendship.friendId : friendship.accountId));
      const friends = friendships.flatMap((friendship): FriendEntry[] => {
        const otherId = friendship.accountId === viewerId ? friendship.friendId : friendship.accountId;
        const account = accounts.get(otherId);
        return account ? [{
          profile: publicAccountProfile(account), friendsSince: friendship.createdAt, remark: friendship.remark,
          lastActiveAt: account.lastActiveAt,
        }] : [];
      }).sort((left, right) => right.friendsSince - left.friendsSince);
      return { friends, total, limit: MAX_FRIENDS };
    },

    async listRequests(viewerId) {
      const [incoming, outgoing] = await Promise.all([
        deps.friends.listIncoming(viewerId),
        deps.friends.listOutgoing(viewerId),
      ]);
      const accounts = await loadAccounts([...incoming, ...outgoing].flatMap((request) => [request.fromId, request.toId]));
      return {
        incoming: incoming.flatMap((request) => toEntry(accounts, request) ?? []).sort((left, right) => right.createdAt - left.createdAt),
        outgoing: outgoing.flatMap((request) => toEntry(accounts, request) ?? []).sort((left, right) => right.createdAt - left.createdAt),
        outgoingLimit: MAX_OUTGOING_FRIEND_REQUESTS,
        incomingLimit: MAX_INCOMING_FRIEND_REQUESTS,
      };
    },

    async countIncomingRequests(viewerId) {
      // 停用账号的申请不出现在列表里，也不能继续占红点；计数必须走同一可见性判断。
      const incoming = await deps.friends.listIncoming(viewerId);
      const accounts = await loadAccounts(incoming.flatMap((request) => [request.fromId, request.toId]));
      return incoming.filter((request) => toEntry(accounts, request) !== undefined).length;
    },

    async sendRequest(viewerId, targetId, message) {
      if (viewerId === targetId) throw new AccountError('cannot-add-self', 'cannot send a friend request to yourself');
      const target = await deps.accounts.findById(targetId);
      if (!target || target.status !== 'active') throw new AccountError('account-not-found', 'account is unavailable');
      if (await deps.friends.findFriendship(viewerId, targetId)) {
        throw new AccountError('already-friends', 'accounts are already friends');
      }
      const viewer = await deps.accounts.findById(viewerId);
      if (!viewer || viewer.status !== 'active') throw new AccountError('account-unavailable', 'account is unavailable');
      const request: FriendRequest = {
        id: deps.requestId(),
        fromId: viewerId,
        toId: targetId,
        message: normalizeFriendRequestMessage(message),
        createdAt: readTime(deps.now),
      };
      const created = await deps.friends.createRequest(request, {
        outgoing: MAX_OUTGOING_FRIEND_REQUESTS,
        incoming: MAX_INCOMING_FRIEND_REQUESTS,
      });
      if (created === 'exists') throw new AccountError('friend-request-exists', 'a pending friend request already exists');
      if (created === 'already-friends') throw new AccountError('already-friends', 'accounts are already friends');
      if (created === 'outgoing-limit-reached' || created === 'incoming-limit-reached') {
        throw new AccountError('friend-request-limit-reached', 'friend request limit reached');
      }
      return {
        id: request.id,
        from: publicAccountProfile(viewer),
        to: publicAccountProfile(target),
        message: request.message,
        createdAt: request.createdAt,
      };
    },

    async acceptRequest(viewerId, requestId) {
      const pending = await deps.friends.findRequest(requestId);
      if (!pending || pending.toId !== viewerId) throw new AccountError('friend-request-not-found', 'friend request does not exist');
      const requester = await deps.accounts.findById(pending.fromId);
      if (!requester || requester.status !== 'active') throw new AccountError('account-not-found', 'account is unavailable');
      const createdAt = readTime(deps.now);
      const result = await deps.friends.createFriendship(pending.fromId, viewerId, createdAt, MAX_FRIENDS);
      if (result === 'limit-reached') throw new AccountError('friend-limit-reached', 'friend limit reached');
      // 关系已存在或刚建立，申请都已被满足，不再留在双方的申请列表里。
      await deps.friends.declineRequest(requestId, viewerId);
      if (result === 'exists') throw new AccountError('already-friends', 'accounts are already friends');
      return {
        profile: publicAccountProfile(requester), friendsSince: createdAt, remark: null,
        lastActiveAt: requester.lastActiveAt,
      };
    },

    async declineRequest(viewerId, requestId) {
      const removed = await deps.friends.declineRequest(requestId, viewerId);
      if (!removed) throw new AccountError('friend-request-not-found', 'friend request does not exist');
      return { requestId: removed.id, fromId: removed.fromId };
    },

    async cancelRequest(viewerId, requestId) {
      const removed = await deps.friends.cancelRequest(requestId, viewerId);
      if (!removed) throw new AccountError('friend-request-not-found', 'friend request does not exist');
      return { requestId: removed.id, toId: removed.toId };
    },

    async removeFriend(viewerId, friendId) {
      const removed = await deps.friends.deleteFriendship(viewerId, friendId);
      if (!removed) throw new AccountError('not-friends', 'accounts are not friends');
    },

    async setRemark(viewerId, friendId, remark) {
      const normalized = normalizeFriendRemark(remark);
      const updated = await deps.friends.setRemark(viewerId, friendId, normalized);
      if (!updated) throw new AccountError('not-friends', 'accounts are not friends');
      return { accountId: friendId, remark: normalized };
    },

    async areFriends(left, right) {
      return (await deps.friends.findFriendship(left, right)) !== undefined;
    },
  };
}
