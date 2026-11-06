import type { AccountId } from '@ticktale/core';

export type AccountStatus = 'active' | 'disabled';

/** 服务端账号记录。跨局身份复用 core 的共享词汇，账号与座位的绑定仍归大厅。 */
export interface Account {
  readonly id: AccountId;
  /** 修剪并转小写后的登录名；唯一性由仓库原子写入保证。 */
  readonly username: string;
  /** 修剪并转小写后的邮箱；唯一性由仓库原子写入保证，暂不作登录标识。 */
  readonly email: string;
  readonly displayName: string;
  /** 规范化后的图片 Data URL；未设置时为 null。 */
  readonly avatar: string | null;
  /** 是否对其他玩家隐藏个人主页；隐藏只影响主页详情，不影响房间内的昵称与头像。 */
  readonly profileHidden: boolean;
  /** Argon2id 编码串（含算法、参数与盐）；只能留在服务端。 */
  readonly passwordHash: string;
  readonly status: AccountStatus;
  /** Unix 毫秒。时钟由宿主注入，不借用游戏引擎的时间。 */
  readonly createdAt: number;
}
