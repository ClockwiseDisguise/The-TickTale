import type { AccountId } from '@ticktale/core';
import type { Account, AccountRole, AccountStatus, RecordsVisibility } from './account.js';

/** 可交给协议层的资料；协议 DTO 的最终形状仍由 protocol 定义。 */
export interface AccountProfile {
  readonly id: AccountId;
  readonly username: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatar: string | null;
  readonly createdAt: number;
  readonly recordsVisibility: RecordsVisibility;
  readonly role: AccountRole;
}

/** 管理端账号投影：在自资料之外带状态，仍不包含密码摘要。 */
export interface AdminAccountProfile extends AccountProfile {
  readonly status: AccountStatus;
}

/** 其他玩家可见的主页资料：不含邮箱、密码摘要与隐私设置本身。 */
export interface PublicAccountProfile {
  readonly id: AccountId;
  readonly username: string;
  readonly displayName: string;
  readonly avatar: string | null;
  readonly createdAt: number;
}

/** 他人主页视图：基本信息始终返回；可见范围只控制对局记录与统计。 */
export interface PublicProfileView {
  readonly profile: PublicAccountProfile;
  readonly recordsVisibility: RecordsVisibility;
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
    recordsVisibility: account.recordsVisibility,
    role: account.role,
  };
}

/** 管理端投影：显式基于 accountProfile，再补 status；绝不包含 passwordHash。 */
export function adminAccountProfile(account: Account): AdminAccountProfile {
  return { ...accountProfile(account), status: account.status };
}

/** 事件与响应共用公开投影：邮箱和隐私设置不离开账号域。 */
export function publicAccountProfile(
  account: Pick<Account, 'id' | 'username' | 'displayName' | 'avatar' | 'createdAt'>,
): PublicAccountProfile {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    avatar: account.avatar,
    createdAt: account.createdAt,
  };
}
