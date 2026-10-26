import { AccountError } from './errors.js';

/** 时钟是宿主配置；非法时间不能落库，否则会造出永不过期的会话。 */
export function readTime(now: () => number): number {
  const value = now();
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AccountError('invalid-configuration', 'clock must return a non-negative safe integer in milliseconds');
  }
  return value;
}
