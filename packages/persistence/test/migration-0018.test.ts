import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

it('upgrades existing accounts with a nullable frame reference and keeps foreign-key deletion local', async () => {
  const client = new PGlite();
  try {
    await migrateBefore(client, 18);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, avatar, avatar_version, records_visibility, password_hash, status, role, created_at)
      VALUES ('alice','alice','alice@gmail.com','爱丽丝','data:image/png;base64,iVBORw0KGgo=','0123456789abcdef','private','retained-hash','disabled','admin',1000)`);
    const fields = 'id, username, email, display_name, avatar, avatar_version, records_visibility, password_hash, status, role, created_at';
    const before = (await client.query(`SELECT ${fields} FROM accounts`)).rows;

    await applyMigration(client, '0018_unusual_mister_sinister');
    expect((await client.query(`SELECT ${fields} FROM accounts`)).rows).toEqual(before);
    expect((await client.query('SELECT avatar_frame_id FROM accounts')).rows).toEqual([{ avatar_frame_id: null }]);
    await client.exec(`INSERT INTO avatar_frames (id, name, image, version, created_at, updated_at)
      VALUES ('golden','金边','data:image/png;base64,iVBORw0KGgo=','0123456789abcdef',1000,1000)`);
    await client.exec("UPDATE accounts SET avatar_frame_id = 'golden' WHERE id = 'alice'");
    await expect(client.exec("UPDATE accounts SET avatar_frame_id = 'missing' WHERE id = 'alice'"))
      .rejects.toMatchObject({ code: '23503' });
    await expect(client.exec("UPDATE accounts SET avatar_frame_id = 'bad id!' WHERE id = 'alice'"))
      .rejects.toMatchObject({ code: '23514' });
    await client.exec("DELETE FROM avatar_frames WHERE id = 'golden'");
    expect((await client.query('SELECT avatar_frame_id FROM accounts')).rows).toEqual([{ avatar_frame_id: null }]);
    expect((await client.query(`SELECT ${fields} FROM accounts`)).rows).toEqual(before);
  } finally {
    await client.close();
  }
}, 30_000);
