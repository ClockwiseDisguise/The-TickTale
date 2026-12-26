import { expect, it } from 'vitest';

import {
  createPgliteDatabase,
} from '../src/pglite.js';

import {
  applyMigration,
  migrateBefore,
} from './migration-test-kit.js';

it('0047 迁移不改变 0044 日用量并封存既有占位', async () => {
  const { client } = createPgliteDatabase();

  try {
    await migrateBefore(client, 47);

    await client.exec(`
      INSERT INTO accounts
        (id,username,email,display_name,password_hash,status,created_at)
      VALUES
        ('alice','alice','alice@example.com',
         'Alice','h','active',1);

      INSERT INTO registration_subjects
        (id,account_id,plugin_id,plugin_version,
         subject_digest,state,expires_at,created_at)
      VALUES
        ('g','alice','ustc-qq-proof','1',
         repeat('a',64),'bound',1001,1);

      INSERT INTO account_ai_trial_usage
        (account_id,period_key,used_requests,updated_at)
      VALUES
        ('alice','2026-12-26',7,1);

      INSERT INTO ai_presets
        (id,name,base_url,revision,created_at,updated_at)
      VALUES
        ('p','Preset','https://model.example/v1',8,1,1);
    `);

    await applyMigration(client, 47);

    const result = await client.query(`
      SELECT
        session_epoch::int AS e,
        browser_epoch::int AS b,
        browser_id,
        expires_at,
        period_key,
        reset_generation::int AS generation,
        used_requests
      FROM accounts a
      JOIN registration_subjects s
        ON s.account_id=a.id
      JOIN account_ai_trial_usage u
        ON u.account_id=a.id
      WHERE a.id='alice'
    `);

    expect(result.rows).toEqual([{
      e: 0,
      b: 0,
      browser_id: null,
      expires_at: null,
      period_key: '2026-12-26',
      generation: 0,
      used_requests: 7,
    }]);

    const preset = await client.query(`
      SELECT
        revision::int AS revision,
        row_version::int AS version
      FROM ai_presets
      WHERE id='p'
    `);

    expect(preset.rows).toEqual([{
      revision: 8,
      version: 1,
    }]);

    const attempts = await client.query(`
      SELECT count(*)::int AS count
      FROM ai_trial_attempts
    `);

    expect(attempts.rows).toEqual([{ count: 0 }]);
  } finally {
    await client.close();
  }
}, 30000);

it('0047 不永久锁定没有账号的已过期主体', async () => {
  const { client } = createPgliteDatabase();

  try {
    await migrateBefore(client, 47);

    await client.exec(`
      INSERT INTO registration_subjects
        (id,account_id,plugin_id,plugin_version,
         subject_digest,state,expires_at,created_at)
      VALUES
        ('lost','missing','ustc-qq-proof','1',
         repeat('b',64),'bound',1001,1);
    `);

    await applyMigration(client, 47);

    const result = await client.query(`
      SELECT expires_at::int AS expires
      FROM registration_subjects
      WHERE id='lost'
    `);

    expect(result.rows).toEqual([{ expires: 1001 }]);
  } finally {
    await client.close();
  }
}, 30000);
