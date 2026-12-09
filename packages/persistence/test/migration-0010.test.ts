import { avatarVersion } from '@ticktale/accounts';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

const avatar = 'data:image/png;base64,iVBORw0KGgo=';

describe('0010 avatar version migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 10);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, avatar, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝','${avatar}','$argon2id$fixture','active',1000),
      ('bob','bob','bob@example.com','鲍勃',null,'$argon2id$fixture','active',1000)`);
    await applyMigration(client, '0010_charming_reaper');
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
