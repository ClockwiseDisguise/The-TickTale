import type { RegistrationSubjectRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createInMemoryAccountRepository,
  createInMemoryRegistrationSubjectRepository, createPostgresRegistrationSubjectRepository,
} from '../src/index.js';
import * as schema from '../src/postgres/schema/index.js';
import { createPgliteTestDatabase, migratePgliteTestDatabase } from '../src/testing/index.js';

const PLUGIN = 'ustc-qq-proof';
const OTHER_PLUGIN = 'invitation-code';
const DIGEST = 'a'.repeat(64);
const OTHER_DIGEST = 'b'.repeat(64);
const TTL = 600_000;
const accountA = 'account-a' as AccountId;
const accountB = 'account-b' as AccountId;
const accountC = 'account-c' as AccountId;

const alreadyUsed = { code: 'admission-already-used' } satisfies { code: string };
const invalidConfiguration = { code: 'invalid-configuration' } satisfies { code: string };
const alice = {
  id: accountA, username: 'alice', email: 'alice@example.com', displayName: 'Alice', passwordHash: 'hash',
  createdAt: 1000, avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book',
  recordsVisibility: 'public', tutorialSeen: false, lastActiveAt: null, status: 'active', role: 'user',
  sessionEpoch: 0, browserEpoch: 0, browserId: null,
} as const;

function sharedCases(name: string, create: () => RegistrationSubjectRepository): void {
  describe(name, () => {
    it('turns a claim into a permanent occupancy after confirm', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);
      await repository.confirm(id);

      // 窗口早已过去，长期占用仍不能被接管。
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL + 1, TTL)).rejects.toMatchObject(alreadyUsed);
    });

    it('rejects a second claim while the window is still open', async () => {
      const repository = create();
      await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);

      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL - 1, TTL)).rejects.toMatchObject(alreadyUsed);
      // 边界：expires_at 恰好等于 now 才算过期。
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL, TTL)).resolves.toMatchObject({ id: expect.any(String) });
    });

    it('takes over an expired pending row', async () => {
      const repository = create();
      const first = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      const second = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL, TTL);
      expect(second.id).not.toBe(first.id);

      await expect(repository.bind(first.id, accountA, 1_000 + TTL)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.confirm(first.id)).rejects.toMatchObject(alreadyUsed);
      // 旧 grant 的 release 认不出新行，不能把接管者删掉。
      await repository.release(first.id);
      await repository.bind(second.id, accountA, 1_000 + TTL);
      await repository.confirm(second.id);
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL * 2, TTL)).rejects.toMatchObject(alreadyUsed);
    });

    it('takes over an unconfirmed bound row', async () => {
      const repository = create();
      const first = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(first.id, accountA, 1_000);
      const second = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL, TTL);
      expect(second.id).not.toBe(first.id);

      await expect(repository.bind(first.id, accountA, 1_000 + TTL)).rejects.toMatchObject(alreadyUsed);
      // 账号若已写入，confirm 必须抛错让上层告警，而不是静默成功。
      await expect(repository.confirm(first.id)).rejects.toMatchObject(alreadyUsed);
      // 接管后 state 复位、account_id 清空，新 grant 才能绑到另一个账号。
      await repository.bind(second.id, accountB, 1_000 + TTL);
    });

    it('rejects bind once the placement window has expired', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);

      // 边界：expires_at 必须严格大于 now；恰好相等即已过期。
      await expect(repository.bind(id, accountA, 1_000 + TTL)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.bind(id, accountA, 1_000 + TTL + 1)).rejects.toMatchObject(alreadyUsed);
      // 失败的 bind 不能改写行：窗口过期后仍可被接管。
      const second = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL, TTL);
      expect(second.id).not.toBe(id);
    });

    it('keeps the old grant from confirming after its bound row is taken over', async () => {
      const repository = create();
      const first = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      // 窗口内绑定成功，随后窗口过期被第二个 claim 接管：旧 grant 的 confirm 必须抛错告警。
      await repository.bind(first.id, accountA, 1_000);
      const second = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL, TTL);

      await expect(repository.confirm(first.id)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.release(first.id)).resolves.toBeUndefined();
      await repository.bind(second.id, accountB, 1_000 + TTL);
      await repository.confirm(second.id);
    });

    it('binds idempotently for the same account, even after the window expires', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);
      await expect(repository.bind(id, accountA, 1_000)).resolves.toBeUndefined();
      // 重试不能因为窗口过期就失败。
      await expect(repository.bind(id, accountA, 1_000 + TTL + 1)).resolves.toBeUndefined();
    });

    it('rejects binding an occupied subject to a different account while the window is valid', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);

      // 窗口仍有效，但行已属于 accountA：换账号必须拒绝，且不能改写原有占用。
      await expect(repository.bind(id, accountB, 1_000)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.bind(id, accountA, 1_000)).resolves.toBeUndefined();
    });

    it('rejects a second subject for the same account', async () => {
      const repository = create();
      const first = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      const second = await repository.claim(PLUGIN, '1.0.0', OTHER_DIGEST, 1_000, TTL);
      await repository.bind(first.id, accountA, 1_000);

      // account_id 唯一：两套实现都必须是 admission-already-used，而不是驱动原始错误。
      await expect(repository.bind(second.id, accountA, 1_000)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.bind(second.id, accountB, 1_000)).resolves.toBeUndefined();
    });

    it('releases idempotently and frees the subject', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.release(id);
      await expect(repository.release(id)).resolves.toBeUndefined();
      await expect(repository.bind(id, accountA, 1_000)).rejects.toMatchObject(alreadyUsed);

      const again = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      expect(again.id).not.toBe(id);
    });

    it('releases a bound but unconfirmed row and frees the subject', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);
      await repository.release(id);

      // 未确认的绑定仍可被 release 释放：旧 grant 既不能 confirm，也不能 bind。
      await expect(repository.confirm(id)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.bind(id, accountA, 1_000)).rejects.toMatchObject(alreadyUsed);

      // 窗口内即可重新 claim，账号也随之释放。
      const again = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      expect(again.id).not.toBe(id);
      await repository.bind(again.id, accountA, 1_000);
    });

    it('keeps a confirmed row when release is called', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);
      await repository.confirm(id);

      // confirm 之后的 release 必须静默忽略，长期占用不能被任何后续调用释放。
      await expect(repository.release(id)).resolves.toBeUndefined();
      await expect(repository.release(id)).resolves.toBeUndefined();
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000 + TTL * 2, TTL)).rejects.toMatchObject(alreadyUsed);
      await expect(repository.confirm(id)).resolves.toBeUndefined();
    });

    it('rejects confirm for a row that no longer belongs to the grant', async () => {
      const repository = create();
      // 行不存在。
      await expect(repository.confirm('missing-id')).rejects.toMatchObject(alreadyUsed);
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      // 仍是 pending：没有账号的行不能转成长期占用。
      await expect(repository.confirm(id)).rejects.toMatchObject(alreadyUsed);
      await repository.release(id);
      await expect(repository.confirm(id)).rejects.toMatchObject(alreadyUsed);
    });

    it('confirms idempotently for an already confirmed row', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);
      await repository.confirm(id);

      await expect(repository.confirm(id)).resolves.toBeUndefined();
      await expect(repository.confirm(id)).resolves.toBeUndefined();
    });

    it('keeps subjects independent per plugin and digest', async () => {
      const repository = create();
      const first = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      const second = await repository.claim(PLUGIN, '1.0.0', OTHER_DIGEST, 1_000, TTL);
      const third = await repository.claim(OTHER_PLUGIN, '1.0.0', DIGEST, 1_000, TTL);

      await repository.bind(first.id, accountA, 1_000);
      await repository.bind(second.id, accountB, 1_000);
      await repository.bind(third.id, accountC, 1_000);
    });

    it('ignores the plugin version in the unique key', async () => {
      const repository = create();
      await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await expect(repository.claim(PLUGIN, '2.0.0', DIGEST, 1_000, TTL)).rejects.toMatchObject(alreadyUsed);

      // 版本不参与身份，但窗口过期后新版本同样可以接管。
      await expect(repository.claim(PLUGIN, '2.0.0', DIGEST, 1_000 + TTL, TTL)).resolves.toMatchObject({ id: expect.any(String) });
    });

    it('lets only one concurrent claim win', async () => {
      const repository = create();
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL)),
      );

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((result) => result.status === 'rejected');
      expect(rejected).toHaveLength(7);
      for (const result of rejected) expect(result.reason).toMatchObject(alreadyUsed);
    });

    it('rejects malformed ids, digests and unsafe timestamps on writes', async () => {
      const repository = create();
      for (const pluginId of ['Ustc-QQ-Proof', 'a', '-invite']) {
        await expect(repository.claim(pluginId, '1.0.0', DIGEST, 1_000, TTL)).rejects.toMatchObject(invalidConfiguration);
      }
      for (const digest of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
        await expect(repository.claim(PLUGIN, '1.0.0', digest, 1_000, TTL)).rejects.toMatchObject(invalidConfiguration);
      }
      for (const now of [-1, 1.5, 9_007_199_254_740_992]) {
        await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, now, TTL)).rejects.toMatchObject(invalidConfiguration);
      }
      // 过期时间越界同样会被 CHECK 拒绝，不能只校验 created_at。
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 9_007_199_254_740_000, TTL)).rejects.toMatchObject(invalidConfiguration);

      // 被拒绝的写入不能留下半行占用。
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL)).resolves.toMatchObject({ id: expect.any(String) });
    });

    it('rejects a claim with a non-positive or non-integer ttl', async () => {
      const repository = create();
      // 窗口已经关闭的占位：claim 会成功但 bind 永远失败，必须在校验阶段拒绝。
      for (const ttlMs of [0, -1, 1.5, Number.NaN]) {
        await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, ttlMs)).rejects.toMatchObject(invalidConfiguration);
      }
      // 被拒绝的写入不能留下半行占用。
      await expect(repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL)).resolves.toMatchObject({ id: expect.any(String) });
    });

    it('rejects bind with an unsafe now', async () => {
      const repository = create();
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      for (const now of [-1, 1.5, 9_007_199_254_740_992]) {
        await expect(repository.bind(id, accountA, now)).rejects.toMatchObject(invalidConfiguration);
      }
      await expect(repository.bind(id, accountA, 1_000)).resolves.toBeUndefined();
    });
  });
}

describe('registration subject repository', () => {
  describe('in-memory adapter', () => {
    sharedCases('shared behaviour', () => createInMemoryRegistrationSubjectRepository());

    it('绑定提交检查窗口，成功后 release 和过期接管均不生效', async () => {
      const accounts = createInMemoryAccountRepository();
      const subjects = accounts.subjects;
      const { id } = await subjects.claim(PLUGIN, '1', DIGEST, 1000, TTL);
      await subjects.bind(id, accountA, 1000);
      await expect(accounts.insertBound(alice, id, () => 1000 + TTL)).rejects.toMatchObject(alreadyUsed);
      expect(await accounts.findById(accountA)).toBeUndefined();
      const next = await subjects.claim(PLUGIN, '1', DIGEST, 1000 + TTL, TTL);
      await subjects.bind(next.id, accountA, 1000 + TTL);
      expect(await accounts.insertBound(alice, next.id, () => 1001 + TTL)).toBe('inserted');
      await subjects.release(next.id);
      await expect(subjects.claim(PLUGIN, '1', DIGEST, 1001 + 2 * TTL, TTL)).rejects.toMatchObject(alreadyUsed);
    });
  });

  describe('PostgreSQL adapter', () => {
    let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
    beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
    beforeEach(async () => { await database.client.exec('TRUNCATE TABLE registration_subjects'); });
    afterAll(async () => { await database?.client.close(); });

    sharedCases('shared behaviour', () => createPostgresRegistrationSubjectRepository(database.db));

    it('旧版确认失败的已建号绑定即使到期也不再转让', async () => {
      const r = createPostgresRegistrationSubjectRepository(
        database.db,
      );

      const { id } = await r.claim(
        PLUGIN,
        '1.0.0',
        DIGEST,
        1000,
        TTL,
      );

      await r.bind(id, accountA, 1000);

      // 模拟旧版本已经插入账号，但 confirm 没有执行成功。
      await database.client.exec(`
        INSERT INTO accounts
          (id,username,email,display_name,password_hash,status,created_at)
        VALUES
          ('account-a','alice','alice@example.com',
           'Alice','h','active',1)
      `);

      try {
        await expect(r.claim(
          PLUGIN,
          '1.0.0',
          DIGEST,
          1000 + TTL,
          TTL,
        )).rejects.toMatchObject(alreadyUsed);

        await r.release(id);

        await expect(r.claim(
          PLUGIN,
          '1.0.0',
          DIGEST,
          1001 + TTL,
          TTL,
        )).rejects.toMatchObject(alreadyUsed);
      } finally {
        await database.client.exec(
          "DELETE FROM accounts WHERE id='account-a'",
        );
      }
    });

    it('确认主体失败时账号插入一起回滚', async () => {
      const { createPostgresAccountRepository } =
        await import('../src/index.js');

      const subjects =
        createPostgresRegistrationSubjectRepository(database.db);

      const accounts = createPostgresAccountRepository(database.db);

      const { id } = await subjects.claim(
        PLUGIN, '1.0.0', DIGEST, 1000, TTL,
      );

      await subjects.bind(id, accountA, 1000);

      await database.client.exec(`
        ALTER TABLE registration_subjects
        ADD CONSTRAINT inject_confirm_failure
        CHECK (expires_at IS NOT NULL)
      `);

      try {
        await expect(
          accounts.insertBound(alice, id, () => 1001),
        ).rejects.toThrow();

        expect(await accounts.findById(accountA)).toBeUndefined();

        const [row] = await database.db
          .select()
          .from(schema.registrationSubjects);

        expect(row).toMatchObject({
          id,
          accountId: accountA,
          state: 'bound',
          expiresAt: 1000 + TTL,
        });
      } finally {
        await database.client.exec(`
          ALTER TABLE registration_subjects
          DROP CONSTRAINT inject_confirm_failure
        `);
      }
      try {
        expect(await accounts.insertBound(alice, id, () => 1002)).toBe('inserted');
        expect(await accounts.findById(accountA)).toEqual(alice);
        await subjects.release(id);
        expect(await database.db.select().from(schema.registrationSubjects))
          .toMatchObject([{ id, accountId: accountA, expiresAt: null }]);
      } finally {
        await database.client.exec("DELETE FROM accounts WHERE id='account-a'");
      }
    });

    it('stores the confirmed row as a permanent bound occupancy', async () => {
      const repository = createPostgresRegistrationSubjectRepository(database.db);
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(id, accountA, 1_000);
      await repository.confirm(id);

      expect(await database.db.select().from(schema.registrationSubjects)).toEqual([{
        id,
        accountId: accountA,
        pluginId: PLUGIN,
        pluginVersion: '1.0.0',
        subjectDigest: DIGEST,
        state: 'bound',
        expiresAt: null,
        createdAt: 1_000,
      }]);
    });

    it('rewrites the whole row when an expired occupancy is taken over', async () => {
      const repository = createPostgresRegistrationSubjectRepository(database.db);
      const first = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await repository.bind(first.id, accountA, 1_000);
      const second = await repository.claim(PLUGIN, '2.0.0', DIGEST, 1_000 + TTL, TTL);

      expect(await database.db.select().from(schema.registrationSubjects)).toEqual([{
        id: second.id,
        accountId: null,
        pluginId: PLUGIN,
        pluginVersion: '2.0.0',
        subjectDigest: DIGEST,
        state: 'pending',
        expiresAt: 1_000 + TTL * 2,
        createdAt: 1_000 + TTL,
      }]);
    });

    it('rejects rows that violate the table constraints', async () => {
      const insert = (
        id: string, accountId: string | null, pluginId: string, digest: string,
        state: string, expiresAt: number | null, createdAt: number,
      ) => database.client.query(
        'INSERT INTO registration_subjects (id, account_id, plugin_id, plugin_version, subject_digest, state, expires_at, created_at)'
        + ' VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [id, accountId, pluginId, '1.0.0', digest, state, expiresAt, createdAt],
      );
      const invalid: readonly (readonly [string | null, string, string, string, number | null, number])[] = [
        [null, 'Ustc-QQ-Proof', DIGEST, 'pending', null, 1_000],
        [null, PLUGIN, 'A'.repeat(64), 'pending', null, 1_000],
        [null, PLUGIN, DIGEST, 'confirmed', null, 1_000],
        ['ghost', PLUGIN, DIGEST, 'pending', null, 1_000],
        // pending 行必须有窗口：expires_at 为 NULL 的 pending 行永远不会被接管或释放。
        [null, PLUGIN, DIGEST, 'pending', null, 1_000],
        [null, PLUGIN, DIGEST, 'bound', null, 1_000],
        [null, PLUGIN, DIGEST, 'pending', -1, 1_000],
        [null, PLUGIN, DIGEST, 'pending', 9_007_199_254_740_992, 1_000],
        [null, PLUGIN, DIGEST, 'pending', null, -1],
        [null, PLUGIN, DIGEST, 'pending', null, 9_007_199_254_740_992],
      ];
      for (const [accountId, pluginId, digest, state, expiresAt, createdAt] of invalid) {
        await expect(insert('row', accountId, pluginId, digest, state, expiresAt, createdAt))
          .rejects.toMatchObject({ code: '23514' });
      }

      // account_id 不设外键：账号还没写入就能绑定。
      await insert('bound', 'ghost-account', PLUGIN, DIGEST, 'bound', 2_000, 1_000);
      await expect(insert('dup-subject', null, PLUGIN, DIGEST, 'pending', 2_000, 1_000))
        .rejects.toMatchObject({ code: '23505' });
      await expect(insert('dup-account', 'ghost-account', PLUGIN, OTHER_DIGEST, 'bound', 2_000, 1_000))
        .rejects.toMatchObject({ code: '23505' });
      // 版本不参与唯一键：同一 subject 换版本仍然冲突。
      await database.client.exec(
        `UPDATE registration_subjects SET plugin_version = '2.0.0' WHERE id = 'bound'`,
      );
      await expect(insert('dup-version', null, PLUGIN, DIGEST, 'pending', 2_000, 1_000))
        .rejects.toMatchObject({ code: '23505' });
    });

    it('applies the migration again on the same instance', async () => {
      const repository = createPostgresRegistrationSubjectRepository(database.db);
      const { id } = await repository.claim(PLUGIN, '1.0.0', DIGEST, 1_000, TTL);
      await migratePgliteTestDatabase(database.db);

      const rows = await database.db.select().from(schema.registrationSubjects);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(id);
    });
  });
});
