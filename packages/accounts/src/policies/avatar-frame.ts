import { MAX_AVATAR_FRAME_NAME_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';

/** 素材名会出现在用户目录里；与昵称同一套可见文本规则，长度独立。 */
export function normalizeAvatarFrameName(value: string): string {
  const normalized = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!normalized || [...normalized].length > MAX_AVATAR_FRAME_NAME_LENGTH
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new AccountError(
      'invalid-avatar-frame',
      `avatar frame name must contain 1-${MAX_AVATAR_FRAME_NAME_LENGTH} visible Unicode code points`,
    );
  }
  return normalized;
}
