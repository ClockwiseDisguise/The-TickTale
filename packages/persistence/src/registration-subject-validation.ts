import { AccountError, ADMISSION_PLUGIN_ID_PATTERN } from '@ticktale/accounts';

/**
 * registration_subjects 入参校验，内存与 PostgreSQL 两套实现共用。
 * 内存实现没有约束兜底，PostgreSQL 实现不能把 23514 / 22P02 原样漏给上层，
 * 因此两边都在应用层按同一套正则与边界拒绝，CHECK 只保留作兜底。
 * 正则与边界与迁移 0032 的 CHECK 逐条等价。
 */

/** 与迁移 0032 的 subject_digest CHECK 同一条正则：大小写或长度不一致的摘要无法与库中占用比对。 */
const SUBJECT_DIGEST_PATTERN = /^[0-9a-f]{64}$/;

/** bigint 列能安全往返 JS number 的上界，与 CHECK 的 9007199254740991 一致。 */
const MAX_TIMESTAMP = Number.MAX_SAFE_INTEGER;

function invalidConfiguration(message: string): AccountError {
  return new AccountError('invalid-configuration', message);
}

function assertTimestamp(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_TIMESTAMP) {
    throw invalidConfiguration(`unsafe registration subject ${label}: ${value}`);
  }
}

/** claim 写入前校验：plugin_id / subject_digest 格式与 created_at / expires_at 边界。 */
export function assertRegistrationSubjectClaim(
  pluginId: string,
  digest: string,
  now: number,
  ttlMs: number,
): void {
  if (typeof pluginId !== 'string' || !ADMISSION_PLUGIN_ID_PATTERN.test(pluginId)) {
    throw invalidConfiguration(`invalid admission plugin id: ${String(pluginId)}`);
  }
  if (typeof digest !== 'string' || !SUBJECT_DIGEST_PATTERN.test(digest)) {
    throw invalidConfiguration(`invalid registration subject digest: ${String(digest)}`);
  }
  assertTimestamp(now, 'created_at');
  // ttlMs 必须是正整数：0 或负数会写出一条窗口已经关闭的 pending 行，
  // claim 看似成功，后续 bind 却永远不成立。
  if (!Number.isInteger(ttlMs) || ttlMs < 1) {
    throw invalidConfiguration(`invalid registration subject ttl: ${String(ttlMs)}`);
  }
  // 过期时间越界同样会被 CHECK 拒绝，不能只校验 created_at。
  assertTimestamp(now + ttlMs, 'expires_at');
}

/** bind 的窗口比较用调用方传入的 now，必须与 claim 同一套边界，否则两实现判定会分叉。 */
export function assertRegistrationSubjectNow(now: number): void {
  assertTimestamp(now, 'now');
}
