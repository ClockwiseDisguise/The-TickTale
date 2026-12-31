import type { AccountId } from '@ticktale/core';
import type { Account, AccountRole, AccountStatus, RecordsVisibility } from './account.js';
import { avatarUrl } from './avatar-url.js';

/** 可交给协议层的资料；协议 DTO 的最终形状仍由 protocol 定义。 */
export interface AccountProfile {
  readonly id: AccountId;
  readonly username: string;
  readonly email: string;
  readonly displayName: string;
  /** 独立头像资源的相对 URL；未设置时为 null。 */
  readonly avatar: string | null;
  /** 选中的头像框素材 id；素材详情由目录接口提供。 */
  readonly avatarFrameId: string | null;
  /** 选中的聊天气泡主题 id；null 表示保留原生气泡。 */
  readonly bubbleThemeId: string | null;
  /** 选中的牌背素材 id；null 表示使用内置牌背。 */
  readonly cardBackId: string | null;
  readonly loadingAnimation: Account['loadingAnimation'];
  readonly createdAt: number;
  readonly recordsVisibility: RecordsVisibility;
  readonly tutorialSeen: boolean;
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
  /** 独立头像资源的相对 URL；未设置时为 null。 */
  readonly avatar: string | null;
  /** 选中的头像框素材 id；null 表示无框。 */
  readonly avatarFrameId: string | null;
  /** 选中的聊天气泡主题 id；null 表示原生气泡。 */
  readonly bubbleThemeId: string | null;
  readonly createdAt: number;
}

/** 他人主页视图：基本信息始终返回；可见范围只控制汇总统计。 */
export interface PublicProfileView {
  readonly profile: PublicAccountProfile;
  readonly recordsVisibility: RecordsVisibility;
}

/** 头像路径复用存储的版本，无头像时为空。 */
function avatarPath(account: Pick<Account, 'id' | 'avatar' | 'avatarVersion'>): string | null {
  return account.avatar && account.avatarVersion
    ? avatarUrl(account.id, account.avatar, account.avatarVersion)
    : null;
}

/** 显式挑字段，账号以后添敏感属性也不会跟着对象展开流出去。 */
export function accountProfile(account: Account): AccountProfile {
  return {
    id: account.id,
    username: account.username,
    email: account.email,
    displayName: account.displayName,
    avatar: avatarPath(account),
    avatarFrameId: account.avatarFrameId,
    bubbleThemeId: account.bubbleThemeId,
    cardBackId: account.cardBackId,
    loadingAnimation: account.loadingAnimation,
    createdAt: account.createdAt,
    recordsVisibility: account.recordsVisibility,
    tutorialSeen: account.tutorialSeen,
    role: account.role,
  };
}

/** 管理端投影：显式基于 accountProfile，再补 status；绝不包含 passwordHash。 */
export function adminAccountProfile(account: Account): AdminAccountProfile {
  return { ...accountProfile(account), status: account.status };
}

/** 事件与响应共用公开投影：邮箱和隐私设置不离开账号域。 */
export function publicAccountProfile(
  account: Pick<Account, 'id' | 'username' | 'displayName' | 'avatar' | 'avatarVersion' | 'avatarFrameId' | 'bubbleThemeId' | 'createdAt'>,
): PublicAccountProfile {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    avatar: avatarPath(account),
    avatarFrameId: account.avatarFrameId,
    bubbleThemeId: account.bubbleThemeId,
    createdAt: account.createdAt,
  };
}

/**
 * 已经过账号投影的资料里，头像已经是缓存 URL；
 * 这里只做字段白名单，不能再把 URL 当成 Data URL 二次派生。
 */
export function projectedPublicProfile(
  profile: Pick<AccountProfile, 'id' | 'username' | 'displayName' | 'avatar' | 'avatarFrameId' | 'bubbleThemeId' | 'createdAt'>,
): PublicAccountProfile {
  return {
    id: profile.id,
    username: profile.username,
    displayName: profile.displayName,
    avatar: profile.avatar,
    avatarFrameId: profile.avatarFrameId,
    bubbleThemeId: profile.bubbleThemeId,
    createdAt: profile.createdAt,
  };
}
