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

describe('0016 game participants migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    for (const name of MIGRATIONS) await apply(client, name);
    await apply(client, '0016_thin_hawkeye');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('creates the snapshot table keyed by seat with no extra index', async () => {
    const columns = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'game_participants' ORDER BY column_name",
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'account_id', 'alignment', 'alive', 'display_name', 'game_id', 'role', 'seat', 'won',
    ]);
    // 主键 (game_id, seat) 已覆盖按对局查询；不额外保留冗余索引。
    const indexes = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'game_participants' ORDER BY indexname",
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(['game_participants_game_id_seat_pk']);
  });

  it('rejects duplicate seats, empty names and out-of-range values', async () => {
    await client.query(
      `INSERT INTO game_records (game_id, winner, ended_at) VALUES
        ('g1','good',1000), ('g2','evil',2000)`,
    );
    const insert = (values: string) => client.query(
      `INSERT INTO game_participants (game_id, seat, account_id, display_name, role, alignment, won, alive)
        VALUES (${values})`,
    );
    await expect(insert("'g1',1,'a1','爱丽丝','washerwoman','good',true,true")).resolves.toBeDefined();
    // 同一局座位唯一，不同对局可以复用座位号。
    await expect(insert("'g1',1,'a2','鲍勃','imp','evil',false,false")).rejects.toThrow();
    await expect(insert("'g2',1,'a2','鲍勃','imp','evil',false,false")).resolves.toBeDefined();
    await expect(insert("'g1',0,'a3','三号','imp','evil',false,true")).rejects.toThrow();
    await expect(insert("'g1',2,'a3','','imp','evil',false,true")).rejects.toThrow();
    await expect(insert("'g1',2,'a3','三号','','evil',false,true")).rejects.toThrow();
    await expect(insert("'g1',2,'a3','三号','imp','neutral',false,true")).rejects.toThrow();
    await expect(insert("'missing',3,'a3','三号','imp','evil',false,true")).rejects.toThrow();
  });

  it('removes participants together with the shared game record', async () => {
    await client.query("DELETE FROM game_records WHERE game_id = 'g1'");
    expect((await client.query('SELECT seat FROM game_participants WHERE game_id = \'g1\'')).rows).toEqual([]);
    expect((await client.query('SELECT game_id, seat FROM game_participants ORDER BY game_id, seat')).rows).toEqual([
      { game_id: 'g2', seat: 1 },
    ]);
  });

  it('upgrades an existing 0015 database without touching stored results', async () => {
    const legacy = new PGlite();
    try {
      for (const name of MIGRATIONS) await apply(legacy, name);
      await legacy.query("INSERT INTO game_records (game_id, winner, ended_at) VALUES ('old-game','evil',3000)");
      await legacy.query(
        `INSERT INTO account_game_results (account_id, game_id, role, alignment, won)
          VALUES ('a1','old-game','imp','evil',true)`,
      );
      await apply(legacy, '0016_thin_hawkeye');
      expect((await legacy.query('SELECT game_id FROM game_records')).rows).toEqual([{ game_id: 'old-game' }]);
      expect((await legacy.query('SELECT game_id FROM account_game_results')).rows).toEqual([{ game_id: 'old-game' }]);
      await legacy.query(
        `INSERT INTO game_participants (game_id, seat, account_id, display_name, role, alignment, won, alive)
          VALUES ('old-game',1,'a1','爱丽丝','imp','evil',true,true)`,
      );
      expect((await legacy.query('SELECT seat FROM game_participants')).rows).toEqual([{ seat: 1 }]);
    } finally {
      await legacy.close();
    }
  });
});
