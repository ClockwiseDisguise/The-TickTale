import { BUBBLE_THEME_INT4_MAX, MAX_BUBBLE_THEME_NAME_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';
import { decodeImageDataUrl } from './avatar.js';
import type { AvatarMime } from './avatar.js';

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

const supportedMimes: ReadonlySet<AvatarMime> = new Set(['image/png', 'image/webp']);
const canonicalColorPattern = /^#[0-9a-f]{6}$/;

/** 素材名会出现在用户目录里；与头像框同一套可见文本规则，长度独立。 */
export function normalizeBubbleThemeName(value: string): string {
  const normalized = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!normalized || [...normalized].length > MAX_BUBBLE_THEME_NAME_LENGTH
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new AccountError(
      'invalid-bubble-theme',
      `bubble theme name must contain 1-${MAX_BUBBLE_THEME_NAME_LENGTH} visible Unicode code points`,
    );
  }
  return normalized;
}

/**
 * 气泡素材只收 PNG / WebP；两者都支持透明，且 `border-image` 不需要解码整张图。
 * 宽高从文件头解析，作为切片几何与最小气泡尺寸的唯一可信来源。
 */
export function normalizeBubbleThemeImage(value: string): NormalizedBubbleThemeImage {
  const decoded = decodeImageDataUrl(value, invalidBubbleTheme);
  if (!supportedMimes.has(decoded.mime)) throw invalidBubbleTheme();
  const size = decoded.mime === 'image/png' ? pngSize(decoded.bytes) : webpSize(decoded.bytes);
  if (!size || !isPositiveInt4(size.width) || !isPositiveInt4(size.height)) throw invalidBubbleTheme();
  return { image: `data:${decoded.mime};base64,${decoded.encoded}`, width: size.width, height: size.height };
}

/** 四条切线非负且左右/上下之和不得超过对应边长；颜色规范化成存储要求的小写形式。 */
export function normalizeBubbleThemeLayout(
  input: BubbleThemeLayoutInput,
  width: number,
  height: number,
): BubbleThemeLayout {
  const slice: BubbleThemeSlice = {
    top: nonNegativeInteger(input.slice.top),
    right: nonNegativeInteger(input.slice.right),
    bottom: nonNegativeInteger(input.slice.bottom),
    left: nonNegativeInteger(input.slice.left),
  };
  if (slice.left + slice.right >= width || slice.top + slice.bottom >= height) throw invalidBubbleTheme();
  if (!isPositiveInt4(input.scaleBp)) throw invalidBubbleTheme();
  const textColor = typeof input.textColor === 'string' ? input.textColor.trim().toLowerCase() : '';
  if (!canonicalColorPattern.test(textColor)) throw invalidBubbleTheme();
  return { slice, scaleBp: input.scaleBp, textColor };
}

function pngSize(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** WebP 三种帧头的尺寸位置不同；动画 WebP 的 border-image 不会播放，直接拒绝。 */
function webpSize(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length < 21) return undefined;
  const fourcc = bytes.toString('latin1', 12, 16);
  if (fourcc === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (fourcc === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return undefined;
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (fourcc === 'VP8X') {
    if (bytes.length < 30 || (bytes[20]! & 0x02) !== 0) return undefined;
    return {
      width: (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)) + 1,
      height: (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) + 1,
    };
  }
  return undefined;
}

function nonNegativeInteger(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw invalidBubbleTheme();
  return value;
}

/** 尺寸与缩放都落 int4 列；PNG 头声明的 uint32 也必须先收进这个范围。 */
function isPositiveInt4(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= BUBBLE_THEME_INT4_MAX;
}

function invalidBubbleTheme(): AccountError {
  return new AccountError('invalid-bubble-theme', 'invalid bubble theme');
}