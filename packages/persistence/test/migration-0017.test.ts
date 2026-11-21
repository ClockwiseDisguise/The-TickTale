import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATION_0017 = '0017_stale_lady_mastermind';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

const MIGRATIONS = [
  '0000_accounts', '0001_account_email', '0002_account_avatar', '0003_account_profile_hidden',
  '0004_friends', '0005_shocking_frightful_four', '0006_amusing_shadow_king',
  '0007_curious_pepper_potts', '0008_late_mastermind', '0009_records_visibility',
  '0010_charming_reaper', '0011_workable_midnight', '0012_invitation_audit',
  '0013_sharp_shinobi_shaw', '0014_huge_karnak', '0015_deep_magneto', '0016_thin_hawkeye',
] as const;

async function apply(target: PGlite, name: string): Promise<void> {
  const sql = (await migration(name)).replaceAll('--> statement-breakpoint', '');
  await target.exec(sql);
}

describe('0017 game journal entries migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    for (const name of MIGRATIONS) await apply(client, name);
    await apply(client, MIGRATION_0017);
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('creates one row per journal entry keyed by (game_id, seq) behind a cascading foreign key', async () => {
    const columns = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'game_journal_entries' ORDER BY column_name",
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual(['entry', 'game_id', 'seq']);
    // 复合主键同时覆盖按对局 + seq 游标的范围查询，不额外保留索引。
    const indexes = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'game_journal_entries' ORDER BY indexname",
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(['game_journal_entries_game_id_seq_pk']);
    const constraint = await client.query<{ delete_rule: string }>(
      `SELECT rc.delete_rule FROM information_schema.referential_constraints rc
        JOIN information_schema.table_constraints tc ON tc.constraint_name = rc.constraint_name
        WHERE tc.table_name = 'game_journal_entries'`,
    );
    expect(constraint.rows).toEqual([{ delete_rule: 'CASCADE' }]);
  });

  it('enforces unique seq, positive seq, object payloads and existing games', async () => {
    await client.query(
      "INSERT INTO game_records (game_id, winner, ended_at) VALUES ('g1','good',1000), ('g2','evil',2000)",
    );
    const insert = (gameId: string, seq: number, entry: string) => client.query(
      `INSERT INTO game_journal_entries (game_id, seq, entry) VALUES ('${gameId}', ${seq}, '${entry}'::jsonb)`,
    );
    await expect(insert('g1', 1, '{"id":"g1:j1","seq":1}')).resolves.toBeDefined();
    await expect(insert('g2', 1, '{"id":"g2:j1","seq":1}')).resolves.toBeDefined();
    // 同一局内 seq 唯一，不同对局可以复用。
    await expect(insert('g1', 1, '{"id":"g1:j1b","seq":1}')).rejects.toThrow();
    await expect(insert('g1', 0, '{"id":"g1:j0","seq":0}')).rejects.toThrow();
    // 条目必须是对象；不存在的对局被外键拒绝。
    await expect(insert('g2', 2, '[]')).rejects.toThrow();
    await expect(insert('g2', 2, 'true')).rejects.toThrow();
    await expect(insert('missing', 1, '{"seq":1}')).rejects.toThrow();
  });

  it('removes entries together with the shared game record', async () => {
    await client.query("DELETE FROM game_records WHERE game_id = 'g1'");
    expect((await client.query("SELECT game_id FROM game_journal_entries WHERE game_id = 'g1'")).rows).toEqual([]);
    expect((await client.query("SELECT game_id FROM game_journal_entries WHERE game_id = 'g2'")).rows).toEqual([
      { game_id: 'g2' },
    ]);
  });

  it('upgrades an existing 0016 database without touching stored results', async () => {
    const legacy = new PGlite();
    try {
      for (const name of MIGRATIONS) await apply(legacy, name);
      await legacy.query("INSERT INTO game_records (game_id, winner, ended_at) VALUES ('old-game','evil',3000)");
      await legacy.query(
        `INSERT INTO account_game_results (account_id, game_id, role, alignment, won)
          VALUES ('a1','old-game','imp','evil',true)`,
      );
      await legacy.query(
        `INSERT INTO game_participants (game_id, seat, account_id, display_name, role, alignment, won, alive)
          VALUES ('old-game',1,'a1','爱丽丝','imp','evil',true,true)`,
      );
      await apply(legacy, MIGRATION_0017);
      expect((await legacy.query('SELECT game_id FROM game_records')).rows).toEqual([{ game_id: 'old-game' }]);
      expect((await legacy.query('SELECT game_id FROM account_game_results')).rows).toEqual([{ game_id: 'old-game' }]);
      expect((await legacy.query('SELECT seat FROM game_participants')).rows).toEqual([{ seat: 1 }]);
      // 升级不写入任何历史日志；新局可以独立追加条目。
      expect((await legacy.query('SELECT game_id FROM game_journal_entries')).rows).toEqual([]);
      await legacy.query(
        `INSERT INTO game_journal_entries (game_id, seq, entry) VALUES ('old-game', 1, '{"seq":1}'::jsonb)`,
      );
      expect((await legacy.query('SELECT game_id FROM game_journal_entries')).rows).toEqual([{ game_id: 'old-game' }]);
    } finally {
      await legacy.close();
    }
  });
});
