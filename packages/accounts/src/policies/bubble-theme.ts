import { BUBBLE_THEME_INT4_MAX, MAX_BUBBLE_THEME_NAME_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';
import {
  isPositiveInt4, nonNegativeInteger, normalizeAssetName, normalizeSizedAssetImage, PNG_WEBP_MIMES,
} from './asset.js';

/** `border-image-slice` 四条切线，源图坐标，不是裁掉透明边。 */
export interface BubbleThemeSlice {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface BubbleThemeLayoutInput {
  readonly slice: BubbleThemeSlice;
  readonly scaleBp: number;
  readonly textColor: string;
}

export type BubbleThemeLayout = BubbleThemeLayoutInput;

export interface NormalizedBubbleThemeImage {
  readonly image: string;
  readonly width: number;
  readonly height: number;
}

const canonicalColorPattern = /^#[0-9a-f]{6}$/;

/** 素材名会出现在用户目录里；与头像框同一套可见文本规则，长度独立。 */
export function normalizeBubbleThemeName(value: string): string {
  return normalizeAssetName(value, {
    maxLength: MAX_BUBBLE_THEME_NAME_LENGTH,
    invalid: (maxLength) => new AccountError(
      'invalid-bubble-theme',
      `bubble theme name must contain 1-${maxLength} visible Unicode code points`,
    ),
  });
}

/**
 * 气泡素材只收 PNG / WebP；两者都支持透明，且 `border-image` 不需要解码整张图。
 * 宽高从文件头解析，作为切片几何与最小气泡尺寸的唯一可信来源。
 */
export function normalizeBubbleThemeImage(value: string): NormalizedBubbleThemeImage {
  return normalizeSizedAssetImage(value, {
    allowedMimes: PNG_WEBP_MIMES,
    int4Max: BUBBLE_THEME_INT4_MAX,
    invalid: invalidBubbleTheme,
  });
}

/** 四条切线非负且左右/上下之和不得超过对应边长；颜色规范化成存储要求的小写形式。 */
export function normalizeBubbleThemeLayout(
  input: BubbleThemeLayoutInput,
  width: number,
  height: number,
): BubbleThemeLayout {
  const slice: BubbleThemeSlice = {
    top: nonNegativeInteger(input.slice.top, invalidBubbleTheme),
    right: nonNegativeInteger(input.slice.right, invalidBubbleTheme),
    bottom: nonNegativeInteger(input.slice.bottom, invalidBubbleTheme),
    left: nonNegativeInteger(input.slice.left, invalidBubbleTheme),
  };
  if (slice.left + slice.right >= width || slice.top + slice.bottom >= height) throw invalidBubbleTheme();
  if (!isPositiveInt4(input.scaleBp, BUBBLE_THEME_INT4_MAX)) throw invalidBubbleTheme();
  const textColor = typeof input.textColor === 'string' ? input.textColor.trim().toLowerCase() : '';
  if (!canonicalColorPattern.test(textColor)) throw invalidBubbleTheme();
  return { slice, scaleBp: input.scaleBp, textColor };
}

function invalidBubbleTheme(): AccountError {
  return new AccountError('invalid-bubble-theme', 'invalid bubble theme');
}
