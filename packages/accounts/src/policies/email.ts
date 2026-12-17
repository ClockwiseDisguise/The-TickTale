import { AccountError } from '../errors.js';

/** 只接受主流邮箱服务商，避免临时域名或拼写错误占用账号身份。 */
const supportedDomains = new Set([
  'gmail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'yahoo.com', 'proton.me',
  'qq.com', 'foxmail.com', '163.com', '126.com', 'yeah.net', 'sina.com', 'sohu.com', '139.com', '189.cn', 'aliyun.com',
  'mail.ustc.edu.cn', 'ustc.edu.cn', 'ustc.edu',
]);

// 先按原文匹配 ASCII 字符集再转小写，避免 Unicode 近形字被折成合法地址。
const emailPattern = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** 邮箱是账号身份的一部分，暂只用于展示与唯一性，不参与登录。 */
export function normalizeEmail(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length === 0 || trimmed.length > 254 || !emailPattern.test(trimmed)) {
    throw invalidEmail();
  }
  const normalized = trimmed.toLowerCase();
  const localPart = normalized.slice(0, normalized.lastIndexOf('@'));
  const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
  if (localPart.length > 64 || !supportedDomains.has(domain)) throw invalidEmail();
  return normalized;
}

function invalidEmail(): AccountError {
  return new AccountError('invalid-email', 'email must be a valid address from a supported provider');
}
