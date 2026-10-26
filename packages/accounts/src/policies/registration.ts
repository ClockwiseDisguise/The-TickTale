import { AccountError } from '../errors.js';

/** 用户名是登录键；只接受 ASCII，避免全角字符等视觉相似名字占用同一身份。 */
export function normalizeUsername(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  // 先验原文再转小写：K 之类 Unicode 字符会被 toLowerCase 折成 ASCII。
  if (!/^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(trimmed)) {
    throw new AccountError('invalid-username', 'username must be 3-32 ASCII letters, digits or underscores, starting with a letter');
  }
  return trimmed.toLowerCase();
}

/** 注册强度按 Unicode 码点计数；原文不修剪、不归一化，空格也是密码的一部分。 */
export function validatePassword(value: string): void {
  if (!isLoginPassword(value) || [...value].length < 15) {
    throw new AccountError('invalid-password', 'password must contain 15-128 Unicode code points');
  }
}

/** 登录只设资源上限，不拿新注册的最小长度门槛拒绝已有账号。 */
export function isLoginPassword(value: string): boolean {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 256
    && [...value].length <= 128
    && !/\p{Cs}/u.test(value);
}
