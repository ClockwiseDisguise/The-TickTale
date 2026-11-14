import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

const MIGRATIONS = [
  '0000_accounts', '0001_account_email', '0002_account_avatar', '0003_account_profile_hidden',
  '0004_friends', '0005_shocking_frightful_four', '0006_amusing_shadow_king',
  '0007_curious_pepper_potts', '0008_late_mastermind', '0009_records_visibility',
  '0010_charming_reaper', '0011_workable_midnight', '0012_invitation_audit',
  '0013_sharp_shinobi_shaw', '0014_huge_karnak', '0015_deep_magneto',
] as const;

async function apply(target: PGlite, name: string): Promise<void> {
  const sql = (await migration(name)).replaceAll('--> statement-breakpoint', '');
  await target.exec(sql);
}

describe('0015 AI preset disable/delete migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    for (const name of MIGRATIONS) await apply(client, name);
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('keeps only the disable marker and physically deletes preset rows', async () => {
    const columns = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'ai_presets' ORDER BY column_name",
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'base_url', 'created_at', 'disabled_at', 'id', 'name', 'revision', 'updated_at',
    ]);

    await client.query(
      `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, disabled_at) VALUES
        ('primary','Primary','https://api.example.com/v1',1,1000,1000,NULL),
        ('local','Local','http://127.0.0.1:11434/v1',2,2000,3000,4000)`,
    );
    const rows = await client.query<{
      id: string; name: string; base_url: string; revision: number; disabled_at: number | null;
    }>('SELECT id, name, base_url, revision, disabled_at FROM ai_presets ORDER BY created_at');
    expect(rows.rows).toEqual([
      { id: 'primary', name: 'Primary', base_url: 'https://api.example.com/v1', revision: 1, disabled_at: null },
      { id: 'local', name: 'Local', base_url: 'http://127.0.0.1:11434/v1', revision: 2, disabled_at: 4000 },
    ]);

    await client.query("DELETE FROM ai_presets WHERE id = 'primary'");
    expect((await client.query('SELECT id FROM ai_presets')).rows).toEqual([{ id: 'local' }]);
  });

  it('still enforces id, name, url, revision and disabled timestamp checks', async () => {
    const insert = (values: string) => client.query(
      `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, disabled_at) VALUES (${values})`,
    );
    await expect(insert("'bad id','Name','https://api.example.com/v1',1,1000,1000,NULL")).rejects.toThrow();
    await expect(insert("'ok','','https://api.example.com/v1',1,1000,1000,NULL")).rejects.toThrow();
    await expect(insert(`'ok','${'名'.repeat(61)}','https://api.example.com/v1',1,1000,1000,NULL`)).rejects.toThrow();
    await expect(insert("'ok','Name','',1,1000,1000,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',0,1000,1000,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',9007199254740992,1000,1000,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,999,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,1000,999")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,2000,2000")).resolves.toBeDefined();
  });

  it('preserves archived timestamps when upgrading an existing 0014 database', async () => {
    const legacy = new PGlite();
    try {
      for (const name of MIGRATIONS.slice(0, -1)) await apply(legacy, name);
      await legacy.query(
        `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, archived_at, invalidated_at) VALUES
          ('kept','Kept','https://api.example.com/v1',1,1000,1000,2000,NULL),
          ('dead','Dead','https://dead.example.com/v1',1,1000,1000,2000,3000)`,
      );
      await apply(legacy, '0015_deep_magneto');
      const rows = await legacy.query<{ id: string; disabled_at: number | null }>(
        'SELECT id, disabled_at FROM ai_presets ORDER BY id',
      );
      expect(rows.rows).toEqual([
        { id: 'dead', disabled_at: 2000 },
        { id: 'kept', disabled_at: 2000 },
      ]);
    } finally {
      await legacy.close();
    }
  });
});
