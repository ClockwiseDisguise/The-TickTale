import { PGlite } from '@electric-sql/pglite';
import type { GameId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createPostgresAiPresetRepository, createPostgresLlmRequestRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateAfter, migrateBefore } from './migration-test-kit.js';

describe('0015 AI preset disable/delete migration', () => {
  it('preserves active, archived and invalidated preset data when upgrading an existing 0014 database', async () => {
    const legacy = new PGlite();
    try {
      await migrateBefore(legacy, 15);
      await legacy.query(
        `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, archived_at, invalidated_at) VALUES
          ('active','Active','http://127.0.0.1:11434/v1',3,500,1500,NULL,NULL),
          ('kept','Kept','https://api.example.com/v1',1,1000,1000,2000,NULL),
          ('dead','Dead','https://dead.example.com/v1',1,1000,1000,2000,3000)`,
      );
      await applyMigration(legacy, '0015_deep_magneto');
      const rows = await legacy.query(
        'SELECT id, name, base_url, revision::int, created_at::int, updated_at::int, disabled_at::int FROM ai_presets ORDER BY id',
      );
      expect(rows.rows).toEqual([
        { id: 'active', name: 'Active', base_url: 'http://127.0.0.1:11434/v1', revision: 3, created_at: 500, updated_at: 1500, disabled_at: null },
        { id: 'dead', name: 'Dead', base_url: 'https://dead.example.com/v1', revision: 1, created_at: 1000, updated_at: 1000, disabled_at: 2000 },
        { id: 'kept', name: 'Kept', base_url: 'https://api.example.com/v1', revision: 1, created_at: 1000, updated_at: 1000, disabled_at: 2000 },
      ]);
    } finally {
      await legacy.close();
    }
  }, 30_000);
});

it('0026 keeps historical presets undeclared and permits normal capability queries after upgrading', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 26);
    await client.exec(`INSERT INTO ai_presets
      (id, name, base_url, revision, created_at, updated_at, disabled_at) VALUES
      ('official', 'Official', 'https://api.deepseek.com/v1', 3, 1000, 2000, NULL),
      ('proxy', 'Proxy', 'https://proxy.example.com/v1', 5, 1500, 2500, 2500)`);

    await applyMigration(client, 26);
    const historical = await client.query(
      'SELECT id, name, base_url, revision::int, created_at::int, updated_at::int, disabled_at::int, capabilities FROM ai_presets ORDER BY id',
    );
    expect(historical.rows).toEqual([
      { id: 'official', name: 'Official', base_url: 'https://api.deepseek.com/v1', revision: 3,
        created_at: 1000, updated_at: 2000, disabled_at: null, capabilities: null },
      { id: 'proxy', name: 'Proxy', base_url: 'https://proxy.example.com/v1', revision: 5,
        created_at: 1500, updated_at: 2500, disabled_at: 2500, capabilities: null },
    ]);

    // 先验证 0026 的原始回填结果，再补齐当前仓库查询所需的后续列（如 0035 的 docs_url）。
    await migrateAfter(client, 26);
    const repository = createPostgresAiPresetRepository(db);
    expect(await repository.list(false)).toEqual([{
      id: 'official', name: 'Official', baseUrl: 'https://api.deepseek.com/v1', revision: 3,
      createdAt: 1000, updatedAt: 2000, disabledAt: null,
    }]);
    expect(await repository.find('proxy')).not.toHaveProperty('capabilities');

    const configured = {
      id: 'configured', name: 'Configured', baseUrl: 'https://other.example.com/v1', revision: 1,
      createdAt: 3000, updatedAt: 3000, disabledAt: null,
      capabilities: { thinking: true, reasoningEfforts: ['max'] as 'max'[], maxOutputTokens: 32768 },
    };
    await repository.insert(configured);
    expect(await repository.find('configured')).toEqual(configured);
    const current = await repository.findVersioned(configured.id);
    expect(await repository.patch(configured.id, current!.rowVersion, {
      capabilities: { thinking: false, reasoningEfforts: [] },
    }, 4000)).toBeDefined();
    expect(await repository.find('configured')).toMatchObject({
      revision: 1, capabilities: { thinking: false, reasoningEfforts: [] },
    });
  } finally {
    await client.close();
  }
}, 30_000);

it('0027 keeps historical llm_request_records provider null and stores provider for new attempts after upgrading', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 27);
    await client.exec(`INSERT INTO game_records
      (game_id, room_id, title, source, roster, storyteller_type, started_at, status, revealed, incomplete) VALUES
      ('g1', 'r1', '测试对局', 'room', 'mixed', 'ai', 1000, 'running', false, false)`);
    await client.exec(`INSERT INTO llm_request_records
      (attempt_id, request_id, kind, game_id, room_id, actor_id, actor_kind, day, task, model, started_at, status, parse_status, execution_status, expired) VALUES
      ('old-attempt', 'req-old', 'initial', 'g1', 'r1', 'storyteller', 'storyteller', 1, 'storyteller', 'deepseek-flash', 1001, 'succeeded', 'succeeded', 'accepted', false)`);

    await applyMigration(client, 27);
    const repository = createPostgresLlmRequestRepository(db);

    const oldRow = await repository.detail('old-attempt');
    expect(oldRow?.provider).toBeNull();

    await repository.start({
      attemptId: 'new-attempt',
      requestId: 'req-new',
      kind: 'initial',
      gameId: 'g1' as GameId,
      roomId: 'r1' as RoomId,
      actorId: 'storyteller',
      actorKind: 'storyteller',
      seat: null,
      day: 1,
      task: 'storyteller',
      model: 'deepseek-flash',
      provider: 'ustc',
      startedAt: 1002,
    });
    const listed = await repository.list({ limit: 10 });
    expect(listed.items.map(item => ({ id: item.attemptId, provider: item.provider }))).toEqual([
      { id: 'new-attempt', provider: 'ustc' },
      { id: 'old-attempt', provider: null },
    ]);
  } finally {
    await client.close();
  }
}, 30_000);
