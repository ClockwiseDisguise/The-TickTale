export const validateDisplayName = (value: string): string | undefined => value.trim() && [...value.trim().normalize('NFC')].length <= 24 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) ? undefined : '昵称需为 1–24 个可见字符';
/** 原图上限只防解码成本；保存时统一压缩到 256×256，服务端 2MB 上限由压缩结果满足。 */
export const MAX_AVATAR_UPLOAD_BYTES = 8 * 1024 * 1024;

export const validateAvatar = (file: {type: string; size: number}): string | undefined => !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type) ? '仅支持 JPG/PNG/GIF/WebP 格式' : file.size > MAX_AVATAR_UPLOAD_BYTES ? '图片大小不可超过 8MB' : undefined;

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return domain ? `${name?.slice(0, 1) ?? ''}***@${domain}` : email;
}
