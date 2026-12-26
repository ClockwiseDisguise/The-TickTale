import { randomUUID } from 'node:crypto';

import type { AccountId } from '@ticktale/core';

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';

import {
  PostgresPool,
  createPostgresDatabase,
  createPostgresAiTrialRepository,
  createPostgresFriendRepository,
  migratePostgresDatabase,
} from '../src/index.js';

const url = process.env.TICKTALE_TEST_POSTGRES_URL;

describe.skipIf(!url)(
  'PostgreSQL concurrent transactions',
  () => {
    const pool = new PostgresPool({
      connectionString: url,
      max: 8,
    });

    const db = createPostgresDatabase(pool);

    beforeAll(async () => {
      await migratePostgresDatabase(db);
    }, 60000);

    afterAll(async () => {
      await pool.end();
    });

    it('两个独立事务竞争接受和撤销，结果始终互斥', async () => {
      const r = createPostgresFriendRepository(db);

      for (let i = 0; i < 20; i++) {
        const suffix = randomUUID().replaceAll('-', '')
          .slice(0, 10);

        const a = `a${suffix}` as AccountId;
        const b = `b${suffix}` as AccountId;
        const requestId = randomUUID();

        await pool.query(`
          INSERT INTO accounts
            (id,username,email,display_name,password_hash,status,created_at)
          VALUES
            ($1,$1,$3,'A','h','active',1),
            ($2,$2,$4,'B','h','active',1)
        `, [
          a,
          b,
          `${a}@example.com`,
          `${b}@example.com`,
        ]);

        try {
          expect(await r.createRequest({
            id: requestId,
            fromId: a,
            toId: b,
            message: null,
            createdAt: 100,
          }, {
            outgoing: 20,
            incoming: 100,
          })).toBe('created');

          const [accept, cancel] = await Promise.all([
            r.acceptRequest(requestId, b, 200, 100),
            r.cancelRequest(requestId, a),
          ]);

          const accepted = accept.status === 'created';

          expect(Number(accepted) + Number(!!cancel)).toBe(1);

          expect(!!await r.findFriendship(a, b))
            .toBe(accepted);

          expect(await r.findRequest(requestId))
            .toBeUndefined();
        } finally {
          await pool.query(
            'DELETE FROM friend_requests WHERE id=$1',
            [requestId],
          );

          await pool.query(`
            DELETE FROM friendships
            WHERE account_low=$1 AND account_high=$2
          `, [a, b]);

          await pool.query(
            'DELETE FROM accounts WHERE id IN ($1,$2)',
            [a, b],
          );
        }
      }
    }, 60000);

    it('20 个事务竞争一次额度，并在锁后复核北京时间 04:00', async () => {
      const accountId = ('a' + randomUUID().slice(0, 8)) as AccountId;
      const presetId = 'p' + randomUUID().slice(0, 8);
      const r = createPostgresAiTrialRepository(db);
      const periodKey = '2088-12-26';
      const reset = Date.parse('2088-12-27T04:00:00+08:00');
      const attempt = { accountId, periodKey, presetId, presetRevision: 1, configVersion: 1,
        aiSeatCount: 1, hasPersonalCredentials: false };
      const reserve = (now: () => number) => r.reserve({ ...attempt, attemptId: randomUUID() }, now);
      let ownsDay = false;
      try {
        await pool.query(`INSERT INTO accounts (id,username,email,display_name,password_hash,status,created_at)
          VALUES ($1,$1,$2,'Alice','h','active',1)`, [accountId, accountId + '@example.com']);
        await pool.query(`INSERT INTO ai_presets (id,name,base_url,revision,created_at,updated_at)
          VALUES ($1,'Trial','https://model.example/v1',1,1,1)`, [presetId]);
        // 仅在专用空测试库中创建配置，不能覆盖其他配置或账本。
        await pool.query(`INSERT INTO ai_trial_config
          (id,enabled,preset_id,model,encrypted_key,default_account_quota,daily_site_limit,updated_at)
          VALUES ('default',true,$1,'m','k',1,100,1)`, [presetId]);
        await pool.query('INSERT INTO ai_trial_daily_usage (period_key,updated_at) VALUES ($1,1)', [periodKey]);
        ownsDay = true;
        const wins = await Promise.all(Array.from({ length: 20 }, () => reserve(() => reset - 1)));
        expect(wins.filter(Boolean)).toHaveLength(1);
        expect((await r.getDailyUsage(periodKey))?.usedRequests).toBe(1);
        await r.adjustAccount(accountId, { resetUsed: true }, reset - 1);
        const lock = await pool.connect();
        try {
          await lock.query('BEGIN');
          await lock.query('SELECT 1 FROM account_ai_trial_usage WHERE account_id=$1 FOR UPDATE', [accountId]);
          let wake!: () => void;
          const started = new Promise<void>(resolve => { wake = resolve; });
          let time = reset - 1;
          const waiting = reserve(() => { wake(); return time; });
          await Promise.race([started, waiting]);
          time = reset;
          await lock.query('COMMIT');
          expect(await waiting).toBe(false);
          expect((await r.getAccountUsage(accountId))?.usedRequests).toBe(0);
          expect((await r.getDailyUsage(periodKey))?.usedRequests).toBe(1);
        } finally {
          await lock.query('ROLLBACK');
          lock.release();
        }
      } finally {
        if (ownsDay) await pool.query('DELETE FROM ai_trial_daily_usage WHERE period_key=$1', [periodKey]);
        await pool.query('DELETE FROM ai_trial_config WHERE preset_id=$1', [presetId]);
        await pool.query('DELETE FROM ai_presets WHERE id=$1', [presetId]);
        await pool.query('DELETE FROM accounts WHERE id=$1', [accountId]);
      }
    }, 60000);
  },
);
