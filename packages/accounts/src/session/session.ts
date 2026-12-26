import type { AccountId } from '@ticktale/core';
import type { AccountProfile } from '../profile.js';

/** 会话存储记录；不含能直接用于登录的原始令牌。 */
export interface SessionRecord {
  readonly tokenHash: string;
  readonly accountId: AccountId;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly sessionEpoch: number;
  readonly browserEpoch: number | null;
  readonly browserId: string | null;
}

/** 仅在创建成功时返回原文；HTTP 宿主应写入安全 Cookie，且不记日志。 */
export interface SessionGrant {
  readonly token: string;
  readonly expiresAt: number;
  readonly profile: AccountProfile;
}
