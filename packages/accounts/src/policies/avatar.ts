import { AccountError } from '../errors.js';

/** 与需求中的上传上限一致；限制的是解码后的图片字节，不是 Data URL 长度。 */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export type AvatarMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

const dataUrlPattern = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const maxBase64Length = Math.ceil(MAX_AVATAR_BYTES / 3) * 4;

const magicBytes: Record<AvatarMime, (bytes: Buffer) => boolean> = {
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/gif': (bytes) => ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1')),
  'image/webp': (bytes) => bytes.subarray(0, 4).toString('latin1') === 'RIFF'
    && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
};

/**
 * 只接受 JPG / PNG / GIF / WebP 的标准 base64 Data URL。声明类型必须与文件头一致，
 * 防止把任意文本伪装成图片存进资料；返回重新编码的规范形式，存储值可稳定比较。
 */
export function normalizeAvatar(value: string): string {
  return normalizeImage(value, invalidAvatar);
}

/** 头像框素材与头像共用 MIME / 体积 / 文件头规则，只是错误码不同。 */
export function normalizeAvatarFrameImage(value: string): string {
  return normalizeImage(value, invalidAvatarFrame);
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

function normalizeImage(value: string, invalid: () => AccountError): string {
  const { mime, encoded } = decodeImageDataUrl(value, invalid);
  return `data:${mime};base64,${encoded}`;
}

function invalidAvatar(): AccountError {
  return new AccountError('invalid-avatar', 'invalid avatar image');
}

function invalidAvatarFrame(): AccountError {
  return new AccountError('invalid-avatar-frame', 'invalid avatar frame image');
}
