import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

it('0018 upgrades existing accounts with a nullable frame reference and keeps foreign-key deletion local', async () => {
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

it('0019 upgrades existing accounts without changing their selected frame and clears only deleted theme references', async () => {
  const client = new PGlite();
  try {
    await migrateBefore(client, 19);
    await client.exec(`
      INSERT INTO avatar_frames (id, name, image, version, created_at, updated_at)
        VALUES ('golden','金边','data:image/png;base64,iVBORw0KGgo=','0123456789abcdef',1000,1000);
      INSERT INTO accounts (id, username, email, display_name, avatar_frame_id, records_visibility, password_hash, status, role, created_at)
        VALUES ('alice','alice','alice@gmail.com','爱丽丝','golden','friends','retained-hash','active','admin',1000);
    `);
    const fields = 'id, username, email, display_name, avatar_frame_id, records_visibility, password_hash, status, role, created_at';
    const before = (await client.query(`SELECT ${fields} FROM accounts`)).rows;

    await applyMigration(client, '0019_neat_joshua_kane');
    expect((await client.query(`SELECT ${fields} FROM accounts`)).rows).toEqual(before);
    expect((await client.query('SELECT bubble_theme_id FROM accounts')).rows).toEqual([{ bubble_theme_id: null }]);
    await client.exec(`INSERT INTO bubble_themes
      (id, name, image, version, width, height, slice_top, slice_right, slice_bottom, slice_left, scale_bp, text_color, created_at, updated_at)
      VALUES ('warm','暖白','data:image/png;base64,iVBORw0KGgo=','0123456789abcdef',325,150,50,62,40,112,620,'#1f2933',1000,1000)`);
    await client.exec("UPDATE accounts SET bubble_theme_id = 'warm' WHERE id = 'alice'");
    await expect(client.exec("UPDATE accounts SET bubble_theme_id = 'missing' WHERE id = 'alice'"))
      .rejects.toMatchObject({ code: '23503' });
    await expect(client.exec("UPDATE accounts SET bubble_theme_id = 'bad id!' WHERE id = 'alice'"))
      .rejects.toMatchObject({ code: '23514' });
    await client.exec("DELETE FROM bubble_themes WHERE id = 'warm'");
    expect((await client.query('SELECT bubble_theme_id FROM accounts')).rows).toEqual([{ bubble_theme_id: null }]);
    expect((await client.query(`SELECT ${fields} FROM accounts`)).rows).toEqual(before);
  } finally {
    await client.close();
  }
}, 30_000);
