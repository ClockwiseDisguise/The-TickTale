import { AccountError } from '../errors.js';

/** 昵称允许中文和补充平面字符；控制字符、格式控制符及段落分隔符不能混入展示。 */
export function normalizeDisplayName(value: string): string {
  const normalized = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  // 在原文上拒绝控制符，避免 trim 把首尾换行吞掉后误当成合法昵称。
  if (!normalized || [...normalized].length > 24 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new AccountError('invalid-display-name', 'display name must contain 1-24 visible Unicode code points');
  }
  return normalized;
}
