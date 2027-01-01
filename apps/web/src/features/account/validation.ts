import { getCopy } from '../../shared/i18n';

export const validateDisplayName = (value: string): string | undefined => value.trim() && [...value.trim().normalize('NFC')].length <= 24 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) ? undefined : getCopy().common.invalidName;
/** 原图上限只防解码成本；保存时统一压缩到 256×256，服务端 2MB 上限由压缩结果满足。 */
export const MAX_AVATAR_UPLOAD_BYTES = 8 * 1024 * 1024;

export const validateAvatar = (file: {type: string; size: number}): string | undefined => !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type) ? getCopy().look.formatError : file.size > MAX_AVATAR_UPLOAD_BYTES ? getCopy().look.sizeError : undefined;

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return domain ? `${name?.slice(0, 1) ?? ''}***@${domain}` : email;
}
