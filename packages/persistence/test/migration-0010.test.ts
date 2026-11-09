import { avatarVersion } from '@ticktale/accounts';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

const avatar = 'data:image/png;base64,iVBORw0KGgo=';

describe('0010 avatar version migration', () => {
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
    ]) await apply(name);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, avatar, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝','${avatar}','$argon2id$fixture','active',1000),
      ('bob','bob','bob@example.com','鲍勃',null,'$argon2id$fixture','active',1000)`);
    await apply('0010_charming_reaper');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('backfills the stored version from existing avatars and leaves empty avatars null', async () => {
    const rows = await client.query<{ id: string; avatar_version: string | null }>(
      'SELECT id, avatar_version FROM accounts ORDER BY id',
    );
    expect(rows.rows).toEqual([
      { id: 'alice', avatar_version: avatarVersion(avatar) },
      { id: 'bob', avatar_version: null },
    ]);
  });

  it('requires the version to match the avatar presence and digest shape', async () => {
    await expect(client.query(
      "UPDATE accounts SET avatar = 'data:image/png;base64,AAAA' WHERE id = 'bob'",
    )).rejects.toThrow();
    await expect(client.query(
      "UPDATE accounts SET avatar_version = '0123456789abcdef' WHERE id = 'bob'",
    )).rejects.toThrow();
    await expect(client.query(
      "UPDATE accounts SET avatar_version = 'not-a-digest' WHERE id = 'alice'",
    )).rejects.toThrow();
  });
});
