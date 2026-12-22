import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

describe('0016 game participants migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 16);
    await applyMigration(client, '0016_thin_hawkeye');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('enforces participant constraints and cascades game deletion', async () => {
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

    await client.query("DELETE FROM game_records WHERE game_id = 'g1'");
    expect((await client.query('SELECT seat FROM game_participants WHERE game_id = \'g1\'')).rows).toEqual([]);
    expect((await client.query('SELECT game_id, seat FROM game_participants ORDER BY game_id, seat')).rows).toEqual([
      { game_id: 'g2', seat: 1 },
    ]);
  });

  it('upgrades an existing 0015 database without touching stored results', async () => {
    const legacy = new PGlite();
    try {
      await migrateBefore(legacy, 16);
      await legacy.query("INSERT INTO game_records (game_id, winner, ended_at) VALUES ('old-game','evil',3000)");
      await legacy.query(
        `INSERT INTO account_game_results (account_id, game_id, role, alignment, won)
          VALUES ('a1','old-game','imp','evil',true)`,
      );
      await applyMigration(legacy, '0016_thin_hawkeye');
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

describe('0017 game journal entries migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 17);
    await applyMigration(client, '0017_stale_lady_mastermind');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('enforces journal entry constraints and cascades game deletion', async () => {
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

    await client.query("DELETE FROM game_records WHERE game_id = 'g1'");
    expect((await client.query("SELECT game_id FROM game_journal_entries WHERE game_id = 'g1'")).rows).toEqual([]);
    expect((await client.query("SELECT game_id FROM game_journal_entries WHERE game_id = 'g2'")).rows).toEqual([
      { game_id: 'g2' },
    ]);
  });

  it('upgrades an existing 0016 database without touching stored results', async () => {
    const legacy = new PGlite();
    try {
      await migrateBefore(legacy, 17);
      await legacy.query("INSERT INTO game_records (game_id, winner, ended_at) VALUES ('old-game','evil',3000)");
      await legacy.query(
        `INSERT INTO account_game_results (account_id, game_id, role, alignment, won)
          VALUES ('a1','old-game','imp','evil',true)`,
      );
      await legacy.query(
        `INSERT INTO game_participants (game_id, seat, account_id, display_name, role, alignment, won, alive)
          VALUES ('old-game',1,'a1','爱丽丝','imp','evil',true,true)`,
      );
      await applyMigration(legacy, '0017_stale_lady_mastermind');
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
