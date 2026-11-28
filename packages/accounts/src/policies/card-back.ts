import { CARD_BACK_INT4_MAX, MAX_CARD_BACK_NAME_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';
import { decodeImageDataUrl } from './avatar.js';
import type { AvatarMime } from './avatar.js';
import { pngImageSize, webpImageSize } from './image-size.js';

export interface NormalizedCardBackImage {
  readonly image: string;
  readonly width: number;
  readonly height: number;
}

const supportedMimes: ReadonlySet<AvatarMime> = new Set(['image/png', 'image/webp']);

/** 素材名会出现在用户目录里；与头像框同一套可见文本规则，长度独立。 */
export function normalizeCardBackName(value: string): string {
  const normalized = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!normalized || [...normalized].length > MAX_CARD_BACK_NAME_LENGTH
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new AccountError(
      'invalid-card-back',
      `card back name must contain 1-${MAX_CARD_BACK_NAME_LENGTH} visible Unicode code points`,
    );
  }
  return normalized;
}

/** 牌背只收 PNG / WebP；宽高从文件头解析，作为客户端等比显示的唯一可信来源。 */
export function normalizeCardBackImage(value: string): NormalizedCardBackImage {
  const decoded = decodeImageDataUrl(value, invalidCardBack);
  if (!supportedMimes.has(decoded.mime)) throw invalidCardBack();
  const size = decoded.mime === 'image/png' ? pngImageSize(decoded.bytes) : webpImageSize(decoded.bytes);
  if (!size || !isPositiveInt4(size.width) || !isPositiveInt4(size.height)) throw invalidCardBack();
  return { image: `data:${decoded.mime};base64,${decoded.encoded}`, width: size.width, height: size.height };
}

/** 宽高都落 int4 列；PNG 头声明的 uint32 也必须先收进这个范围。 */
function isPositiveInt4(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= CARD_BACK_INT4_MAX;
}

function invalidCardBack(): AccountError {
  return new AccountError('invalid-card-back', 'invalid card back');
}
