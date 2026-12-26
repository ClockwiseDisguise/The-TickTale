import { AccountError } from '@ticktale/accounts';
import type { AccountInsertResult, RegistrationSubjectRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { randomUUID } from 'node:crypto';
import {
  assertRegistrationSubjectClaim, assertRegistrationSubjectNow,
} from '../registration-subject-validation.js';

interface SubjectRow {
  readonly id: string;
  readonly accountId: AccountId | null;
  readonly pluginId: string;
  readonly pluginVersion: string;
  readonly subjectDigest: string;
  readonly state: 'pending' | 'bound';
  readonly expiresAt: number | null;
  readonly createdAt: number;
}

function alreadyUsed(): AccountError {
  return new AccountError('admission-already-used', 'the registration subject is already used');
}

/** 单进程内存实现：占用只在进程内，重启即清空，这是 memory 模式的既定语义。 */
export function createInMemoryRegistrationSubjectRepository(hasAccount: (id: AccountId) => boolean = () => false):
RegistrationSubjectRepository & {
  commit(id: string, accountId: AccountId, at: number, insert: () => AccountInsertResult): AccountInsertResult;
} {
  const rows = new Map<string, SubjectRow>();
  const idsBySubject = new Map<string, string>();

  // 检查与写入之间不能有 await：单进程内一次 JS turn 只会有一个 claim 看到空位。
  function claimSubject(pluginId: string, pluginVersion: string, digest: string, now: number, ttlMs: number) {
    assertRegistrationSubjectClaim(pluginId, digest, now, ttlMs);
    const expiresAt = now + ttlMs;

    const key = `${pluginId}\u0000${digest}`;
    const existingId = idsBySubject.get(key);
    const existing = existingId === undefined ? undefined : rows.get(existingId);
    // expires_at 为 NULL 即已确认的长期占用，与未过期的窗口一样不能被接管。
    if (existing && (existing.expiresAt === null || existing.expiresAt > now
      || existing.accountId !== null && hasAccount(existing.accountId))) throw alreadyUsed();
    if (existing) rows.delete(existing.id);

    const row: SubjectRow = {
      id: randomUUID(),
      accountId: null,
      pluginId,
      pluginVersion,
      subjectDigest: digest,
      state: 'pending',
      expiresAt,
      createdAt: now,
    };
    rows.set(row.id, row);
    idsBySubject.set(key, row.id);
    return { id: row.id };
  }

  return {
    commit(id, accountId, at, insert) {
      assertRegistrationSubjectNow(at);
      const row = rows.get(id);
      if (!row || row.state !== 'bound' || row.accountId !== accountId
        || row.expiresAt === null || row.expiresAt <= at) throw alreadyUsed();
      const result = insert();
      if (result === 'inserted') rows.set(id, { ...row, expiresAt: null });
      return result;
    },
    async claim(pluginId, pluginVersion, digest, now, ttlMs) {
      return claimSubject(pluginId, pluginVersion, digest, now, ttlMs);
    },
    async bind(id, accountId, now) {
      assertRegistrationSubjectNow(now);
      const row = rows.get(id);
      // 已绑到同一账号：重试必须成功，且不受窗口是否过期影响。
      if (row?.state === 'bound' && row.accountId === accountId) return;
      // 行不存在（已 release 或已被过期接管）、已绑到别的账号、pending 但窗口已过期，
      // 都说明 subject 不再属于本 grant；窗口已过期必须拒绝，否则过期行会被绑定后又被接管。
      if (!row || row.state !== 'pending' || row.expiresAt === null || row.expiresAt <= now) throw alreadyUsed();
      // 与 PostgreSQL 的 account_id 唯一约束等价：一个账号不能同时持有两个 subject。
      if ([...rows.values()].some((other) => other.accountId === accountId)) throw alreadyUsed();
      rows.set(id, { ...row, state: 'bound', accountId });
    },
    async confirm(id) {
      const row = rows.get(id);
      // 行不存在、仍是 pending 或已被过期接管都要抛错：账号已写入，上层靠抛错记日志告警。
      // 已确认的行（expires_at 已是 NULL）再次 confirm 只是把同样的值再写一遍，幂等成功。
      if (!row || row.state !== 'bound') throw alreadyUsed();
      rows.set(id, { ...row, expiresAt: null });
    },
    async release(id) {
      const row = rows.get(id);
      // 行已被接管时 id 不匹配，接管者的新行不会被误删；已确认的长期占用行同样不能删。
      if (!row || row.expiresAt === null || row.accountId !== null && hasAccount(row.accountId)) return;
      rows.delete(id);
      const key = `${row.pluginId}\u0000${row.subjectDigest}`;
      if (idsBySubject.get(key) === id) idsBySubject.delete(key);
    },
  };
}
