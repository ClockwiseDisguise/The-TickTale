import { MAX_AVATAR_FRAME_NAME_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';
import { normalizeAssetName } from './asset.js';

/** 素材名会出现在用户目录里；与昵称同一套可见文本规则，长度独立。 */
export function normalizeAvatarFrameName(value: string): string {
  return normalizeAssetName(value, {
    maxLength: MAX_AVATAR_FRAME_NAME_LENGTH,
    invalid: (maxLength) => new AccountError(
      'invalid-avatar-frame',
      `avatar frame name must contain 1-${maxLength} visible Unicode code points`,
    ),
  });
}
