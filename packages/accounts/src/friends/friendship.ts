import type { AccountId } from '@ticktale/core';
import type { PublicAccountProfile } from '../profile.js';

/** 好友上限按“关系条数”计，不区分谁先发起。 */
export const MAX_FRIENDS = 100;
/** 待处理的好友申请上限：发出方按账号计，接收方按收件箱计。 */
export const MAX_OUTGOING_FRIEND_REQUESTS = 20;
export const MAX_INCOMING_FRIEND_REQUESTS = 100;
/** 备注与昵称同长上限，替换进座位等窄布局时不至于溢出。 */
export const MAX_FRIEND_REMARK_CODE_POINTS = 24;

/** 无向关系按账号 id 的字典序存成唯一一对，双方读同一条记录。 */
export interface Friendship {
  readonly accountId: AccountId;
  readonly friendId: AccountId;
  readonly createdAt: number;
}

/** 查看者视角下的关系快照：remark 是查询者自己的备注，对对方不可见。 */
export interface FriendshipView extends Friendship {
  readonly remark: string | null;
}

/**
 * 好友申请有方向；同一对账号最多存在一条待处理申请（无论谁发起），
 * 由仓库的唯一约束守住，服务层不先查再写。
 */
export interface FriendRequest {
  readonly id: string;
  readonly fromId: AccountId;
  readonly toId: AccountId;
  readonly message: string | null;
  readonly createdAt: number;
}

export type FriendRelation = 'none' | 'friend' | 'incoming' | 'outgoing';

export interface FriendSearchResult {
  readonly profile: PublicAccountProfile;
  readonly relation: FriendRelation;
}

export interface FriendEntry {
  readonly profile: PublicAccountProfile;
  readonly friendsSince: number;
  readonly remark: string | null;
  /** 对方最近一次成功解析会话的时间；从未活跃为 null。 */
  readonly lastActiveAt: number | null;
}

export interface FriendRequestEntry {
  readonly id: string;
  readonly from: PublicAccountProfile;
  readonly to: PublicAccountProfile;
  readonly message: string | null;
  readonly createdAt: number;
}

export interface FriendList {
  /** 只含仍有效账号的资料；失效账号的关系仍计入 total。 */
  readonly friends: readonly FriendEntry[];
  /** 与 limit 同一口径：按好友关系条数计。 */
  readonly total: number;
  readonly limit: number;
}

export interface FriendRequestList {
  readonly incoming: readonly FriendRequestEntry[];
  readonly outgoing: readonly FriendRequestEntry[];
  readonly outgoingLimit: number;
  readonly incomingLimit: number;
}
