import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

describe('0013 AI settings migration', () => {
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
      '0007_curious_pepper_potts', '0008_late_mastermind', '0009_records_visibility',
      '0010_charming_reaper', '0011_workable_midnight', '0012_invitation_audit',
      '0013_sharp_shinobi_shaw',
    ]) await apply(name);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝','$argon2id$fixture','active',1000)`);
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('stores one encrypted payload per account and cascades with the account', async () => {
    await client.query(
      "INSERT INTO account_ai_settings (account_id, payload, updated_at) VALUES ('alice','v1.ciphertext',1000)",
    );
    const rows = await client.query<{ payload: string; updated_at: number }>(
      "SELECT payload, updated_at FROM account_ai_settings WHERE account_id = 'alice'",
    );
    expect(rows.rows).toEqual([{ payload: 'v1.ciphertext', updated_at: 1000 }]);

    await client.query("DELETE FROM accounts WHERE id = 'alice'");
    const remaining = await client.query('SELECT account_id FROM account_ai_settings');
    expect(remaining.rows).toEqual([]);
  });

  it('enforces the payload and timestamp checks and the account foreign key', async () => {
    await client.query(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at) VALUES
      ('bob','bob','bob@example.com','鲍勃','$argon2id$fixture','active',1000)`);
    await expect(client.query(
      "INSERT INTO account_ai_settings (account_id, payload, updated_at) VALUES ('bob','',1000)",
    )).rejects.toThrow();
    await expect(client.query(
      "INSERT INTO account_ai_settings (account_id, payload, updated_at) VALUES ('bob','v1.ciphertext',-1)",
    )).rejects.toThrow();
    await expect(client.query(
      "INSERT INTO account_ai_settings (account_id, payload, updated_at) VALUES ('missing','v1.ciphertext',1000)",
    )).rejects.toThrow();
  });
});
