import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

const insert = (values: string): Promise<unknown> => client.query(
  `INSERT INTO invitation_codes
    (id, code, kind, max_uses, used_count, expires_at, created_by, created_at)
   VALUES ${values}`,
);

let client: PGlite;

describe('0011 invitation codes migration', () => {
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
      '0010_charming_reaper',
    ]) await apply(name);
    await apply('0011_workable_midnight');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('accepts one row per invitation kind', async () => {
    await insert(`('usage','ABCDEFGHJK','usage',3,0,null,'admin',1000)`);
    await insert(`('time','BCDEFGHJKM','time',null,0,2000,'admin',1000)`);
    await insert(`('permanent','CDEFGHJKMN','permanent',null,0,null,'admin',1000)`);
    const rows = await client.query<{ id: string }>('SELECT id FROM invitation_codes ORDER BY id');
    expect(rows.rows.map(row => row.id)).toEqual(['permanent', 'time', 'usage']);
  });

  it('rejects limits that do not match the kind', async () => {
    await expect(insert(`('u1','DEFGHJKMNP','usage',3,0,2000,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('u2','EFGHJKMNPQ','usage',0,0,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('u5','PQRSTVWXYZ','usage',null,0,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('t1','FGHJKMNPQR','time',3,0,2000,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('t2','GHJKMNPQRS','time',null,0,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('p1','HJKMNPQRST','permanent',3,0,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('p2','JKMNPQRSTV','permanent',null,0,2000,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('x1','KMNPQRSTVW','forever',null,0,null,'admin',1000)`)).rejects.toThrow();
  });

  it('rejects used counts above the limit and ambiguous code characters', async () => {
    await expect(insert(`('u3','MNPQRSTVWX','usage',2,3,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('u4','NPQRSTVWXY','usage',2,-1,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('bad1','ABCDEFGH0K','permanent',null,0,null,'admin',1000)`)).rejects.toThrow();
    await expect(insert(`('bad2','ABCDEFGHI','permanent',null,0,null,'admin',1000)`)).rejects.toThrow();
  });
});
