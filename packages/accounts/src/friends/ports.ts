import type { AccountId } from '@ticktale/core';
import type { Account } from '../account.js';
import type { FriendRelation, FriendRequest, Friendship, FriendshipView } from './friendship.js';

export type CreateFriendRequestResult =
  | 'created'
  | 'exists'
  | 'already-friends'
  | 'outgoing-limit-reached'
  | 'incoming-limit-reached';

export type CreateFriendshipResult = 'created' | 'exists' | 'limit-reached';

export type AcceptFriendRequestResult =
  | { status: 'created'; requester: Account }
  | { status: 'exists' | 'not-found' | 'account-not-found' | 'limit-reached' };

export interface FriendRequestLimits {
  readonly outgoing: number;
  readonly incoming: number;
}

/**
 * 好友关系的仓库端口。与账号仓库相同：读返回快照；唯一性与上限必须由
 * 单条原子写（或同一事务）裁决，服务层不得用“先查再写”冒充并发保护。
 */
export interface FriendRepository {
  /** 返回查询者视角：remark 是查询者自己给对方设的备注。 */
  listFriends(accountId: AccountId): Promise<readonly FriendshipView[]>;
  countFriends(accountId: AccountId): Promise<number>;
  findFriendship(left: AccountId, right: AccountId): Promise<Friendship | undefined>;
  /** 双方任一侧达到上限即返回 limit-reached；已存在返回 exists。 */
  createFriendship(left: AccountId, right: AccountId, createdAt: number, limit: number): Promise<CreateFriendshipResult>;
  deleteFriendship(left: AccountId, right: AccountId): Promise<boolean>;
  /** 只改 owner 自己对 friend 的那一列；不是好友或记录不存在返回 false。 */
  setRemark(ownerId: AccountId, friendId: AccountId, remark: string | null): Promise<boolean>;

  /** 批量判断查看者与候选账号的关系；none 不出现在结果里，由服务层补齐。 */
  relations(accountId: AccountId, otherIds: readonly AccountId[]): Promise<ReadonlyMap<AccountId, Exclude<FriendRelation, 'none'>>>;

  listIncoming(accountId: AccountId): Promise<readonly FriendRequest[]>;
  listOutgoing(accountId: AccountId): Promise<readonly FriendRequest[]>;
  /**
   * 删除与该账号相关的全部待处理申请（收发双向），返回删除条数。
   * 账号停用后这些申请既不可见也不可处理，不能继续占用双方的收件/发件名额。
   */
  deleteRequestsFor(accountId: AccountId): Promise<number>;
  findRequest(id: string): Promise<FriendRequest | undefined>;
  /** 同一对账号的待处理申请唯一；方向相反也算冲突。 */
  createRequest(request: FriendRequest, limits: FriendRequestLimits): Promise<CreateFriendRequestResult>;
  /** 校验双方和容量，建立关系与消费申请共用一次提交。 */
  acceptRequest(requestId: string, toId: AccountId, at: number, limit: number): Promise<AcceptFriendRequestResult>;
  declineRequest(requestId: string, acceptorId: AccountId): Promise<FriendRequest | undefined>;
  cancelRequest(requestId: string, requesterId: AccountId): Promise<FriendRequest | undefined>;
}
