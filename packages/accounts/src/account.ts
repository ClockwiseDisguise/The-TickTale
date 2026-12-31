import type { AccountId, LoadingAnimation } from '@ticktale/core';

export type AccountStatus = 'active' | 'disabled';
export type AccountRole = 'user' | 'admin';
/** 汇总统计的可见范围；昵称、头像等基本信息始终公开。 */
export type RecordsVisibility = 'public' | 'friends' | 'private';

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
  /**
   * 头像内容摘要（16 位十六进制）；写入头像时计算一次并随账号保存，
   * 资料投影与图片读取直接复用，不再重复摘要。无头像时为 null。
   */
  readonly avatarVersion: string | null;
  /** 选中的头像框素材 id；null 表示未选择。素材本体由管理员维护。 */
  readonly avatarFrameId: string | null;
  /** 选中的聊天气泡主题 id；null 表示保留原生气泡。素材本体由管理员维护。 */
  readonly bubbleThemeId: string | null;
  /** 选中的牌背素材 id；null 表示使用内置牌背。素材本体由管理员维护。 */
  readonly cardBackId: string | null;
  readonly loadingAnimation: LoadingAnimation;
  /** 汇总统计的可见范围；昵称、头像等基本信息仍公开。 */
  readonly recordsVisibility: RecordsVisibility;
  /** 是否已完成首次新手教程；false 时登录后自动进入欢迎页。 */
  readonly tutorialSeen: boolean;
  /** Argon2id 编码串（含算法、参数与盐）；只能留在服务端。 */
  readonly passwordHash: string;
  readonly sessionEpoch: number;
  readonly browserEpoch: number;
  readonly browserId: string | null;
  readonly status: AccountStatus;
  /** 应用级角色；公开主页投影不包含该字段。 */
  readonly role: AccountRole;
  /** Unix 毫秒。时钟由宿主注入，不借用游戏引擎的时间。 */
  readonly createdAt: number;
  /** 最近一次成功解析会话的时间；从未活跃为 null。 */
  readonly lastActiveAt: number | null;
}
