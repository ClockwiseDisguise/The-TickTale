import { createHash } from 'node:crypto';
import type { AccountId } from '@ticktale/core';
import type { AvatarMime } from './policies/avatar.js';

const extensionByMime: Record<AvatarMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const mimePattern = /^data:(image\/(?:png|jpeg|gif|webp));base64,/;

/** 头像资源：版本是内容摘要，URL 变化本身就承担缓存失效。 */
export interface AvatarImage {
  readonly version: string;
  readonly mime: AvatarMime;
  readonly bytes: Buffer;
}

/**
 * 取内容摘要前 16 位；同图同 URL，换图换 URL，浏览器可长期缓存。
 * 只在写入头像时计算一次，结果随账号保存；投影与读取阶段不得再调用。
 */
export function avatarVersion(dataUrl: string): string {
  return createHash('sha256').update(dataUrl).digest('hex').slice(0, 16);
}

export function avatarExtension(mime: AvatarMime): string {
  return extensionByMime[mime];
}

/** 资源相对路径的统一形状：路径前缀 + 资源 id + 版本化文件名。 */
export function assetUrl(prefix: string, id: string, dataUrl: string, version: string): string {
  return `/api/${prefix}/${id}/${version}.${avatarExtension(readMime(dataUrl))}`;
}

/** 资料投影里只放这个相对路径；版本来自账号存储，不再对内容重新摘要。 */
export function avatarUrl(id: AccountId, dataUrl: string, version: string): string {
  return assetUrl('avatars', id, dataUrl, version);
}

/** 头像框素材与头像同构：版本化 URL，换图换 URL。 */
export function avatarFrameUrl(id: string, dataUrl: string, version: string): string {
  return assetUrl('avatar-frames', id, dataUrl, version);
}

/** 气泡主题素材同理：目录只引用版本化图片，换图即换地址。 */
export function bubbleThemeUrl(id: string, dataUrl: string, version: string): string {
  return assetUrl('bubble-themes', id, dataUrl, version);
}

/** 牌背素材同理：目录只引用版本化图片，换图即换地址。 */
export function cardBackUrl(id: string, dataUrl: string, version: string): string {
  return assetUrl('card-backs', id, dataUrl, version);
}

/** 读取图片本体：版本直接取存储值，只有 MIME 与字节需要从 Data URL 解出。 */
export function avatarImage(dataUrl: string, version: string): AvatarImage {
  return {
    version,
    mime: readMime(dataUrl),
    bytes: Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'),
  };
}

function readMime(dataUrl: string): AvatarMime {
  const match = mimePattern.exec(dataUrl);
  if (!match) throw new Error('stored avatar is not a canonical image data URL');
  return match[1] as AvatarMime;
}
