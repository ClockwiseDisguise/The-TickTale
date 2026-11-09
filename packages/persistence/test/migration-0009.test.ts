import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

describe('0009 records visibility migration', () => {
  let client: PGlite;

  const apply = async (name: string): Promise<void> => {
    const sql = (await migration(name)).replaceAll('--> statement-breakpoint', '');
    await client.exec(sql);
  };

  beforeAll(async () => {
    client = new PGlite();
    for (const name of [
      '0000_accounts', '0001_account_email', '0002_account_avatar', '0003_account_profile_hidden',
      '0004_friends', '0005_shocking_frightful_four', '0006_amusing_shadow_king',
      '0007_curious_pepper_potts', '0008_late_mastermind',
    ]) await apply(name);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, profile_hidden, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝',true,'$argon2id$fixture','active',1000),
      ('bob','bob','bob@example.com','鲍勃',false,'$argon2id$fixture','active',1000)`);
    await apply('0009_records_visibility');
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
