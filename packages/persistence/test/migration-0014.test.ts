import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

describe('0014 AI presets migration', () => {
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
      '0013_sharp_shinobi_shaw', '0014_huge_karnak',
    ]) await apply(name);
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('stores active, archived and invalidated presets with its own timestamps', async () => {
    await client.query(
      `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, archived_at, invalidated_at) VALUES
        ('primary','Primary','https://api.example.com/v1',1,1000,1000,NULL,NULL),
        ('local','Local','http://127.0.0.1:11434/v1',2,2000,3000,4000,NULL),
        ('dead','Dead','https://dead.example.com/v1',3,3000,5000,4000,5000)`,
    );
    const rows = await client.query<{
      id: string; name: string; base_url: string; revision: number; created_at: number; updated_at: number;
      archived_at: number | null; invalidated_at: number | null;
    }>('SELECT id, name, base_url, revision, created_at, updated_at, archived_at, invalidated_at FROM ai_presets ORDER BY created_at');
    expect(rows.rows).toEqual([
      {
        id: 'primary', name: 'Primary', base_url: 'https://api.example.com/v1', revision: 1,
        created_at: 1000, updated_at: 1000, archived_at: null, invalidated_at: null,
      },
      {
        id: 'local', name: 'Local', base_url: 'http://127.0.0.1:11434/v1', revision: 2,
        created_at: 2000, updated_at: 3000, archived_at: 4000, invalidated_at: null,
      },
      {
        id: 'dead', name: 'Dead', base_url: 'https://dead.example.com/v1', revision: 3,
        created_at: 3000, updated_at: 5000, archived_at: 4000, invalidated_at: 5000,
      },
    ]);

    await client.query("DELETE FROM ai_presets WHERE id = 'primary'");
    expect((await client.query('SELECT id FROM ai_presets ORDER BY id')).rows)
      .toEqual([{ id: 'dead' }, { id: 'local' }]);
  });

  it('enforces id, name, url, revision and timestamp checks', async () => {
    const insert = (values: string) => client.query(
      `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, archived_at, invalidated_at) VALUES (${values})`,
    );
    await expect(insert("'bad id','Name','https://api.example.com/v1',1,1000,1000,NULL,NULL")).rejects.toThrow();
    await expect(insert("'ok','','https://api.example.com/v1',1,1000,1000,NULL,NULL")).rejects.toThrow();
    await expect(insert(`'ok','${'名'.repeat(61)}','https://api.example.com/v1',1,1000,1000,NULL,NULL`)).rejects.toThrow();
    await expect(insert("'ok','Name','',1,1000,1000,NULL,NULL")).rejects.toThrow();
    // 修订号必须从 1 开始且不超过安全整数。
    await expect(insert("'ok','Name','https://api.example.com/v1',0,1000,1000,NULL,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',9007199254740992,1000,1000,NULL,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,999,NULL,NULL")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,1000,999,NULL")).rejects.toThrow();
    // 失效必须有归档时间，且失效时间不能早于归档时间。
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,2000,NULL,2000")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,2000,2000,1999")).rejects.toThrow();
    await expect(insert("'ok','Name','https://api.example.com/v1',1,1000,2000,2000,2000")).resolves.toBeDefined();
  });
});
