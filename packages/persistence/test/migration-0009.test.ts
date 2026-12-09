import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

describe('0009 records visibility migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 9);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, profile_hidden, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝',true,'$argon2id$fixture','active',1000),
      ('bob','bob','bob@example.com','鲍勃',false,'$argon2id$fixture','active',1000)`);
    await applyMigration(client, '0009_records_visibility');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('maps hidden accounts to private and public accounts to public', async () => {
    const rows = await client.query<{ id: string; records_visibility: string }>(
      'SELECT id, records_visibility FROM accounts ORDER BY id',
    );
    expect(rows.rows).toEqual([
      { id: 'alice', records_visibility: 'private' },
      { id: 'bob', records_visibility: 'public' },
    ]);
  });

  it('defaults new accounts to public and rejects unknown visibility values', async () => {
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at)
      VALUES ('carol','carol','carol@example.com','卡罗尔','$argon2id$fixture','active',1000)`);
    const rows = await client.query<{ records_visibility: string }>(
      "SELECT records_visibility FROM accounts WHERE id = 'carol'",
    );
    expect(rows.rows).toEqual([{ records_visibility: 'public' }]);
    await expect(client.query(
      "UPDATE accounts SET records_visibility = 'everyone' WHERE id = 'bob'",
    )).rejects.toThrow();
  });
});
