export const validateDisplayName = (value: string): string | undefined => value.trim() && [...value.trim().normalize('NFC')].length <= 24 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) ? undefined : '昵称需为 1–24 个可见字符';
export const validateAvatar = (file: {type: string; size: number}): string | undefined => !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type) ? '仅支持 JPG/PNG/GIF/WebP 格式' : file.size > 2 * 1024 * 1024 ? '图片大小不可超过 2MB' : undefined;

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return domain ? `${name?.slice(0, 1) ?? ''}***@${domain}` : email;
}
