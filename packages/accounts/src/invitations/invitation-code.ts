import type { AccountId } from '@ticktale/core';
import { AccountError } from '../errors.js';

/** usage 按剩余次数，time 按截止时间，permanent 两者都不限制。 */
export type InvitationCodeKind = 'usage' | 'time' | 'permanent';

export interface InvitationCode {
  readonly id: string;
  /** 规范化后的大写邀请码；仅管理员与注册请求持有。 */
  readonly code: string;
  readonly kind: InvitationCodeKind;
  /** usage 类型的总次数；其他类型为 null。 */
  readonly maxUses: number | null;
  /** 已成功注册的次数；注册失败会回滚。 */
  readonly usedCount: number;
  /** time 类型的截止时间（Unix 毫秒）；其他类型为 null。 */
  readonly expiresAt: number | null;
  readonly createdBy: AccountId;
  readonly createdAt: number;
  readonly revokedAt: number | null;
}

export const INVITATION_CODE_LENGTH = 10;

/** 去掉空格和连字符，避免复制粘贴时因展示格式失败。 */
export function normalizeInvitationCode(value: string): string {
  const normalized = typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[\s-]/g, '')
    : '';
  if (!new RegExp(`^[A-HJ-NP-Z2-9]{${INVITATION_CODE_LENGTH}}$`).test(normalized)) {
    throw new AccountError('invitation-invalid', 'invitation code is invalid');
  }
  return normalized;
}
