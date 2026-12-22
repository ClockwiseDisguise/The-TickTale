import { AccountError } from '../errors.js';
import { ASSET_IMAGE_MIMES, normalizeAssetDataUrl } from './asset.js';

export { decodeImageDataUrl, MAX_AVATAR_BYTES } from './asset.js';
export type { AvatarMime, DecodedImage } from './asset.js';

/**
 * 只接受 JPG / PNG / GIF / WebP 的标准 base64 Data URL。声明类型必须与文件头一致，
 * 防止把任意文本伪装成图片存进资料；返回重新编码的规范形式，存储值可稳定比较。
 */
export function normalizeAvatar(value: string): string {
  return normalizeAssetDataUrl(value, { allowedMimes: ASSET_IMAGE_MIMES, invalid: invalidAvatar });
}

/** 头像框素材与头像共用 MIME / 体积 / 文件头规则，只是错误码不同。 */
export function normalizeAvatarFrameImage(value: string): string {
  return normalizeAssetDataUrl(value, { allowedMimes: ASSET_IMAGE_MIMES, invalid: invalidAvatarFrame });
}

function invalidAvatar(): AccountError {
  return new AccountError('invalid-avatar', 'invalid avatar image');
}

function invalidAvatarFrame(): AccountError {
  return new AccountError('invalid-avatar-frame', 'invalid avatar frame image');
}
