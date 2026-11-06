import type { AccountId } from '@ticktale/core';
import type { Account } from './account.js';

/** 可交给协议层的资料；协议 DTO 的最终形状仍由 protocol 定义。 */
export interface AccountProfile {
  readonly id: AccountId;
  readonly username: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatar: string | null;
  readonly createdAt: number;
  readonly profileHidden: boolean;
}

/** 其他玩家可见的主页资料：不含邮箱、密码摘要与隐私设置本身。 */
export interface PublicAccountProfile {
  readonly id: AccountId;
  readonly username: string;
  readonly displayName: string;
  readonly avatar: string | null;
  readonly createdAt: number;
}

/** 显式挑字段，账号以后添敏感属性也不会跟着对象展开流出去。 */
export function accountProfile(account: Account): AccountProfile {
  return {
    id: account.id,
    username: account.username,
    email: account.email,
    displayName: account.displayName,
    avatar: account.avatar,
    createdAt: account.createdAt,
    profileHidden: account.profileHidden,
  };
}

export function publicAccountProfile(account: Account): PublicAccountProfile {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    avatar: account.avatar,
    createdAt: account.createdAt,
  };
}
