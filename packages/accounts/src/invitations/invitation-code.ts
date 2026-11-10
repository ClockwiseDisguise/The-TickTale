import type { AccountId } from '@ticktale/core';
import { AccountError } from '../errors.js';

/** usage 按剩余次数，time 按截止时间，permanent 两者都不限制。 */
export type InvitationCodeKind = 'usage' | 'time' | 'permanent';

export interface InvitationCode {
  readonly id: string;
  /** 规范化后的 10 位大写邀请码。 */
  readonly code: string;
  readonly kind: InvitationCodeKind;
  /** usage 类型的总次数；其他类型为 null。 */
  readonly maxUses: number | null;
  /** 已成功注册的次数；注册失败会回滚。 */
  readonly usedCount: number;
  /** 截止时间；usage 类型可保留已有期限，未限制时为 null。 */
  readonly expiresAt: number | null;
  readonly createdBy: AccountId;
  readonly createdAt: number;
  readonly revokedAt: number | null;
  readonly usedAt?: number | null;
  readonly usedBy?: AccountId | null;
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
