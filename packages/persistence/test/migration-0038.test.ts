import { expect, it } from 'vitest';
import type { AccountId, GameId } from '@ticktale/core';
import { createPostgresGameArchiveRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

it('回填真人说书人和模拟账号，无法确认房主的历史 AI 联机局保留空值', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 38);
    await client.exec(`
      INSERT INTO accounts (id, username, display_name, email, password_hash, status, created_at)
        VALUES ('a', 'alice', '小月', 'alice@example.org', 'test', 'active', 1);
      INSERT INTO game_records (game_id, source, storyteller_type) VALUES
        ('online', 'room', 'human'), ('offline', 'live-storytelling', 'human'),
        ('solo', 'simulation', 'ai'), ('unknown', 'room', 'ai');
      INSERT INTO game_archive_participants (game_id, actor_id, account_id, kind, actor_type, display_name) VALUES
        ('online', 'a', 'a', 'storyteller', 'human', '旧昵称'), ('offline', 'a', 'a', 'storyteller', 'human', '说书人'),
        ('solo', 'a', 'a', 'controller', 'human', '小月'), ('unknown', 'a', 'a', 'player', 'human', '小月');
    `);
    await applyMigration(client, '0038_game_starter');
    const archive = createPostgresGameArchiveRepository(db);
    const admin = { kind: 'admin' } as const;
    await archive.start({ gameId: 'new' as GameId, source: 'room', title: null, roomId: null, startedAt: 2,
      storytellerType: 'ai', roster: 'ai', participants: [], starter: { accountId: 'a' as AccountId, displayName: '小月' } });
    const page = await archive.list(admin, { limit: 10, query: '@ALICE' });
    expect(page.items.map(game => [game.gameId, game.starterDisplayName])).toEqual([
      ['new', '小月'], ['solo', '小月'], ['online', '旧昵称'], ['offline', '小月'],
    ]);
    expect(await archive.detail(admin, 'unknown' as GameId)).toMatchObject({ starterUsername: null, starterDisplayName: null });
  } finally { await client.close(); }
}, 30_000);
