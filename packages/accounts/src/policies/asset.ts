import { ASSET_INT4_MAX } from '@ticktale/core';
import type { AccountError } from '../errors.js';
import { pngImageSize, webpImageSize } from './image-size.js';

/** 头像与装扮素材共用的上传上限；限制的是解码后的图片字节，不是 Data URL 长度。 */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export type AvatarMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/** 头像与头像框接受的全部图片类型。 */
export const ASSET_IMAGE_MIMES: ReadonlySet<AvatarMime> = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
]);
/** 需要服务端解析尺寸的素材（气泡主题、卡背）只收 PNG / WebP。 */
export const PNG_WEBP_MIMES: ReadonlySet<AvatarMime> = new Set(['image/png', 'image/webp']);

const dataUrlPattern = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const maxBase64Length = Math.ceil(MAX_AVATAR_BYTES / 3) * 4;

const magicBytes: Record<AvatarMime, (bytes: Buffer) => boolean> = {
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/gif': (bytes) => ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1')),
  'image/webp': (bytes) => bytes.subarray(0, 4).toString('latin1') === 'RIFF'
    && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
};

export interface NormalizeAssetNameOptions {
  readonly maxLength: number;
  /** 按长度上限构造错误；调用方决定错误码与消息主语。 */
  readonly invalid: (maxLength: number) => AccountError;
}

/** 素材名会出现在用户目录里；与昵称同一套可见文本规则，长度上限由调用方指定。 */
export function normalizeAssetName(value: string, { maxLength, invalid }: NormalizeAssetNameOptions): string {
  const normalized = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!normalized || [...normalized].length > maxLength
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw invalid(maxLength);
  }
  return normalized;
}

export interface DecodedImage {
  readonly mime: AvatarMime;
  /** 已通过往返编码校验的 base64 载荷。 */
  readonly encoded: string;
  readonly bytes: Buffer;
}

/**
 * 头像类素材的公共解码入口：标准 base64 Data URL、体积上限、声明类型与文件头一致。
 * 调用方自行决定接受的 MIME 与错误码；返回规范形式所需的原始片段。
 */
export function decodeImageDataUrl(value: string, invalid: () => AccountError): DecodedImage {
  const match = dataUrlPattern.exec(value);
  if (!match) throw invalid();
  const mime = match[1] as AvatarMime;
  const encoded = match[2]!;
  if (encoded.length > maxBase64Length) throw invalid();
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_AVATAR_BYTES
    || bytes.length < 12 || !magicBytes[mime](bytes)
    || bytes.toString('base64') !== encoded) {
    throw invalid();
  }
  return { mime, encoded, bytes };
}

export interface AssetImageOptions {
  readonly allowedMimes: ReadonlySet<AvatarMime>;
  readonly invalid: () => AccountError;
}

/** 只需规范化 Data URL 的素材（头像、头像框）：解码后按白名单校验并输出规范形式。 */
export function normalizeAssetDataUrl(value: string, { allowedMimes, invalid }: AssetImageOptions): string {
  const decoded = decodeImageDataUrl(value, invalid);
  if (!allowedMimes.has(decoded.mime)) throw invalid();
  return `data:${decoded.mime};base64,${decoded.encoded}`;
}

export interface NormalizedAssetImage {
  readonly image: string;
  readonly width: number;
  readonly height: number;
}

export interface SizedAssetImageOptions extends AssetImageOptions {
  readonly int4Max: number;
}

/**
 * 需要服务端尺寸的素材（气泡主题、卡背）：PNG / WebP 白名单，
 * 宽高从文件头解析，必须是正数且落在存储列上限内。
 */
export function normalizeSizedAssetImage(
  value: string,
  { allowedMimes, int4Max, invalid }: SizedAssetImageOptions,
): NormalizedAssetImage {
  const decoded = decodeImageDataUrl(value, invalid);
  if (!allowedMimes.has(decoded.mime)) throw invalid();
  const size = decoded.mime === 'image/png' ? pngImageSize(decoded.bytes) : webpImageSize(decoded.bytes);
  if (!size || !isPositiveInt4(size.width, int4Max) || !isPositiveInt4(size.height, int4Max)) throw invalid();
  return { image: `data:${decoded.mime};base64,${decoded.encoded}`, width: size.width, height: size.height };
}

/** 尺寸与缩放都落 int4 列；PNG 头声明的 uint32 也必须先收进这个范围。 */
export function isPositiveInt4(value: number, max: number = ASSET_INT4_MAX): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= max;
}

export function nonNegativeInteger(value: number, invalid: () => AccountError): number {
  if (!Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
}
