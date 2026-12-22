import { CARD_BACK_INT4_MAX, MAX_CARD_BACK_NAME_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';
import { normalizeAssetName, normalizeSizedAssetImage, PNG_WEBP_MIMES } from './asset.js';

export interface NormalizedCardBackImage {
  readonly image: string;
  readonly width: number;
  readonly height: number;
}

/** 素材名会出现在用户目录里；与头像框同一套可见文本规则，长度独立。 */
export function normalizeCardBackName(value: string): string {
  return normalizeAssetName(value, {
    maxLength: MAX_CARD_BACK_NAME_LENGTH,
    invalid: (maxLength) => new AccountError(
      'invalid-card-back',
      `card back name must contain 1-${maxLength} visible Unicode code points`,
    ),
  });
}

/** 牌背只收 PNG / WebP；宽高从文件头解析，作为客户端等比显示的唯一可信来源。 */
export function normalizeCardBackImage(value: string): NormalizedCardBackImage {
  return normalizeSizedAssetImage(value, {
    allowedMimes: PNG_WEBP_MIMES,
    int4Max: CARD_BACK_INT4_MAX,
    invalid: invalidCardBack,
  });
}

function invalidCardBack(): AccountError {
  return new AccountError('invalid-card-back', 'invalid card back');
}
