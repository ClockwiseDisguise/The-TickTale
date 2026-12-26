import { AccountError } from '@ticktale/accounts';
import type { RegistrationSubjectRepository } from '@ticktale/accounts';
import { and, eq, gt, isNotNull, lte, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { randomUUID } from 'node:crypto';
import {
  assertRegistrationSubjectClaim, assertRegistrationSubjectNow,
} from '../../registration-subject-validation.js';
import * as schema from '../schema/index.js';

function alreadyUsed(): AccountError {
  return new AccountError('admission-already-used', 'the registration subject is already used');
}

/** bind 唯一允许被翻译成 alreadyUsed 的约束：account_id 上的唯一键。 */
const ACCOUNT_ID_UNIQUE_CONSTRAINT = 'registration_subjects_account_id_unique';

/** pglite 复用同一份实现：两者同为 PgDatabase，SQL 与生产 PostgreSQL 完全一致。 */
export function createPostgresRegistrationSubjectRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): RegistrationSubjectRepository {
  const table = schema.registrationSubjects;
  // 旧版可能已写入账号但尚未清空占位窗口，禁止接管或释放。
  const unregistered = sql`not exists (
    select 1 from ${schema.accounts} as registered where registered.id = ${table.accountId}
  )`;
  return {
    async claim(pluginId, pluginVersion, digest, now, ttlMs) {
      // 与内存实现同一套应用层校验：不能把 CHECK 的 23514 或 bigint 解析的 22P02 漏给上层。
      assertRegistrationSubjectClaim(pluginId, digest, now, ttlMs);
      // 判定与写入必须在同一条语句里：并发注册同一 subject 时先查再写会让两个请求都通过。
      const values = {
        id: randomUUID(),
        accountId: null,
        pluginId,
        pluginVersion,
        subjectDigest: digest,
        state: 'pending' as const,
        expiresAt: now + ttlMs,
        createdAt: now,
      };
      const rows = await database.insert(table).values(values)
        .onConflictDoUpdate({
          target: [table.pluginId, table.subjectDigest],
          // id 必须一并改写：bind / release 靠 id 认出归属，旧 grant 才会自然失效。
          set: values,
          // 已确认的长期占用 expires_at 为 NULL，永远匹配不上，因此不会被接管。
          where: and(isNotNull(table.expiresAt), lte(table.expiresAt, now), unregistered),
        })
        .returning({ id: table.id });
      const row = rows[0];
      // 无返回行 = 唯一冲突且占位窗口未过，只能是「已被占用」。
      if (!row) throw alreadyUsed();
      return { id: row.id };
    },
    async bind(id, accountId, now) {
      assertRegistrationSubjectNow(now);
      let rows: readonly { id: string }[];
      try {
        rows = await database.update(table)
          .set({ state: 'bound', accountId })
          .where(and(
            eq(table.id, id),
            or(
              // 窗口必须仍然有效：过期行随时会被 claim 接管，绑定成功只会换来 confirm 落空。
              and(eq(table.state, 'pending'), gt(table.expiresAt, now)),
              // 已绑到同一账号时幂等成功，且不因窗口过期而失败，否则重试会炸。
              and(eq(table.state, 'bound'), eq(table.accountId, accountId)),
            ),
          ))
          .returning({ id: table.id });
      } catch (error) {
        // account_id 唯一冲突 = 该账号已持有另一个 subject；只转换这一类，其他数据库错误原样抛出。
        // 只认这一条约束名：将来新增的唯一索引 / 触发器若报 23505，不能被误判成「账号已被占用」。
        const constraint = driverField(error, 'constraint');
        if (driverField(error, 'code') === '23505'
          && (constraint === undefined || constraint === ACCOUNT_ID_UNIQUE_CONSTRAINT)) {
          throw alreadyUsed();
        }
        throw error;
      }
      // 行不存在（已 release 或已被过期接管）、pending 但窗口已过期、已绑到别的账号，
      // 都说明 subject 不再属于本 grant。
      if (rows.length === 0) throw alreadyUsed();
    },
    async confirm(id) {
      // 只清 bound 行的窗口：pending 行没有账号，转成长期占用会永久锁死该 subject。
      // 已确认的行 state 仍是 bound，条件仍成立，重复 confirm 只是把 NULL 再写一遍。
      const rows = await database.update(table)
        .set({ expiresAt: null })
        .where(and(eq(table.id, id), eq(table.state, 'bound')))
        .returning({ id: table.id });
      // 匹配 0 行 = 行不存在、仍是 pending 或已被过期接管；账号此刻已写入，
      // 必须抛错让上层记 error 日志告警，静默成功会让重复注册无迹可寻。
      if (rows.length === 0) throw alreadyUsed();
    },
    async release(id) {
      // 按 id 删除：行已被接管时 id 不匹配，接管者的新行不会被误删。
      // 只删未确认（expires_at 非 NULL）的行：已确认的长期占用不能被任何后续 release 释放。
      await database.delete(table).where(and(eq(table.id, id), isNotNull(table.expiresAt), unregistered));
    },
  };
}

/** drizzle 会把驱动错误包进 cause；沿链条取驱动字段（code / constraint）。 */
function driverField(error: unknown, field: 'code' | 'constraint'): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 4; depth++) {
    const value = (current as Record<string, unknown>)[field];
    if (typeof value === 'string') return value;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
