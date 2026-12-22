import { PGlite } from '@electric-sql/pglite';
import { avatarVersion } from '@ticktale/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

describe('0007 account game retention migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 7);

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

    await applyMigration(client, '0007_curious_pepper_potts');
    await applyMigration(client, '0008_late_mastermind');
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

describe('0009 records visibility migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 9);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, profile_hidden, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝',true,'$argon2id$fixture','active',1000),
      ('bob','bob','bob@example.com','鲍勃',false,'$argon2id$fixture','active',1000)`);
    await applyMigration(client, '0009_records_visibility');
  }, 30_000);

  afterAll(async () => { await client?.close(); });

  it('maps hidden accounts to private and public accounts to public', async () => {
    const rows = await client.query<{ id: string; records_visibility: string }>(
      'SELECT id, records_visibility FROM accounts ORDER BY id',
    );
    expect(rows.rows).toEqual([
      { id: 'alice', records_visibility: 'private' },
      { id: 'bob', records_visibility: 'public' },
    ]);
  });

  it('defaults new accounts to public and rejects unknown visibility values', async () => {
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at)
      VALUES ('carol','carol','carol@example.com','卡罗尔','$argon2id$fixture','active',1000)`);
    const rows = await client.query<{ records_visibility: string }>(
      "SELECT records_visibility FROM accounts WHERE id = 'carol'",
    );
    expect(rows.rows).toEqual([{ records_visibility: 'public' }]);
    await expect(client.query(
      "UPDATE accounts SET records_visibility = 'everyone' WHERE id = 'bob'",
    )).rejects.toThrow();
  });
});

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

describe('0024 tutorial seen migration', () => {
  let client: PGlite;

  beforeAll(async () => {
    client = new PGlite();
    await migrateBefore(client, 24);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝','$argon2id$fixture','active',1000)`);
    await applyMigration(client, 24);
  }, 60_000);

  afterAll(async () => { await client?.close(); });

  it('marks existing accounts unseen so each sees the tutorial once', async () => {
    const rows = await client.query<{ tutorial_seen: boolean }>(
      "SELECT tutorial_seen FROM accounts WHERE id = 'alice'",
    );
    expect(rows.rows).toEqual([{ tutorial_seen: false }]);
  });

  it('defaults new accounts to unseen and rejects NULL', async () => {
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at)
      VALUES ('bob','bob','bob@example.com','鲍勃','$argon2id$fixture','active',1000)`);
    const rows = await client.query<{ tutorial_seen: boolean }>(
      "SELECT tutorial_seen FROM accounts WHERE id = 'bob'",
    );
    expect(rows.rows).toEqual([{ tutorial_seen: false }]);
    await expect(client.query(`INSERT INTO accounts
      (id, username, email, display_name, tutorial_seen, password_hash, status, created_at)
      VALUES ('carol','carol','carol@example.com','卡罗尔',NULL,'$argon2id$fixture','active',1000)`)).rejects.toThrow();
  });
});
