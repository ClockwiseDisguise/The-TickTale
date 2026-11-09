import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = async (name: string): Promise<string> => readFile(
  new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8',
);

describe('0007 account game retention migration', () => {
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
    ]) await apply(name);

    const rows = [
      "('alice','g1','washerwoman','good',true,1001)",
      "('bob','g1','imp','evil',false,1001)",
      "('alice','solo-old','washerwoman','good',true,500)",
    ];
    for (let index = 2; index <= 21; index += 1) {
      rows.push(`('alice','g${index}','washerwoman','good',true,${1000 + index})`);
    }
    await client.exec(`INSERT INTO account_game_results
      (account_id, game_id, role, alignment, won, played_at) VALUES ${rows.join(',')}`);

    await apply('0007_curious_pepper_potts');
    await apply('0008_late_mastermind');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('backfills shared records and all-time counters before pruning', async () => {
    const records = await client.query<{ game_id: string; winner: string; ended_at: number }>(
      'SELECT game_id, winner, ended_at FROM game_records ORDER BY ended_at',
    );
    // solo-old 已无引用被删除；g1 仍被 bob 引用，g2..g21 由 alice 保留。
    expect(records.rows.map(row => row.game_id)).toEqual([
      'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10',
      'g11', 'g12', 'g13', 'g14', 'g15', 'g16', 'g17', 'g18', 'g19', 'g20', 'g21',
    ]);
    expect(records.rows[0]).toEqual({ game_id: 'g1', winner: 'good', ended_at: 1001 });
  });

  it('counts every pre-migration game even when the reference was pruned', async () => {
    const stats = await client.query<{
      games: number; wins: number; good_games: number; good_wins: number; evil_games: number; evil_wins: number;
    }>('SELECT games, wins, good_games, good_wins, evil_games, evil_wins FROM account_stats WHERE account_id = $1', ['alice']);
    expect(stats.rows[0]).toEqual({
      games: 22, wins: 22, good_games: 22, good_wins: 22, evil_games: 0, evil_wins: 0,
    });
    const roles = await client.query<{ role: string; games: number; wins: number }>(
      'SELECT role, games, wins FROM account_role_stats WHERE account_id = $1', ['alice'],
    );
    expect(roles.rows).toEqual([{ role: 'washerwoman', games: 22, wins: 22 }]);
  });

  it('keeps only the latest 20 references per account and drops played_at', async () => {
    const counts = await client.query<{ account_id: string; count: number }>(
      'SELECT account_id, count(*)::int AS count FROM account_game_results GROUP BY account_id ORDER BY account_id',
    );
    expect(counts.rows).toEqual([
      { account_id: 'alice', count: 20 },
      { account_id: 'bob', count: 1 },
    ]);
    const kept = await client.query<{ game_id: string }>(
      'SELECT game_id FROM account_game_results WHERE account_id = $1 ORDER BY game_id', ['alice'],
    );
    expect(kept.rows.map(row => row.game_id)).not.toContain('g1');
    expect(kept.rows.map(row => row.game_id)).not.toContain('solo-old');

    const playedAt = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'account_game_results' AND column_name = 'played_at'",
    );
    expect(playedAt.rows).toEqual([]);
  });
});
