import type { AccountId, GameId } from '@ticktale/core';
import { expect, it } from 'vitest';
import {
  createPostgresGameArchiveRepository, createPostgresGameStatsRepository, createPostgresLlmRequestRepository, createPostgresModeUsageRepository,
} from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateAfter, migrateBefore } from './migration-test-kit.js';

it('0057 保留游客编号，按北京时间补回有据可查的操作，不从访问量推算 IP 或活跃', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 57);
    const at = Date.parse('2026-12-23T00:01:00+08:00');
    await client.exec(`
      INSERT INTO guest_visits(code, mode, created_at, last_seen, last_action_at)
        VALUES ('A','room',1,${at},${at}), ('B','room',2,${at},NULL);
      INSERT INTO guest_entries(day, code, requests) VALUES
        ('2026-12-21','A',0), ('2026-12-22','A',300), ('2026-12-23','A',1), ('2026-12-23','B',50);
      INSERT INTO mode_usage(day, metric, total) VALUES
        ('2026-12-23','accountVisits',501), ('2026-12-23','storyResumed',2);
    `);
    await applyMigration(client, 57);
    const usage = createPostgresModeUsageRepository(db);
    const dates = { first: '2026-12-21', last: '2026-12-23' };
    const report = await usage.report(dates, at - 1);
    expect(report.room).toMatchObject({ operated: 1, sessions: 2, active: 1 });
    expect(report.days['2026-12-21']?.room.operated).toBe(1);
    expect(report.days['2026-12-22']?.room.operated).toBe(0);
    expect(report.days['2026-12-23']?.room.operated).toBe(1);
    expect(await usage.visits({ ...dates, mode: 'room', hideBefore: 0, operated: true, limit: 5, offset: 0 }))
      .toMatchObject({ total: 1, items: [{ code: 'A' }] });
    expect(await usage.since(dates.first)).toEqual([{ day: dates.last, metric: 'storyResumed', total: 2 }]);
    expect(await usage.networks({ ...dates, offset: 0, limit: 5 })).toMatchObject({ distinct: 0, items: [] });
    const row = (await client.query('SELECT * FROM guest_entries LIMIT 1')).rows[0];
    expect(row).not.toHaveProperty('requests');
  } finally { await client.close(); }
}, 30_000);

it('0042–0043 保留历史汇总差额、原始事件和已结算结果，同一局只计一次', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 42);
    const day = '2026-12-23';
    const usage = createPostgresModeUsageRepository(db);
    await client.exec(`
      INSERT INTO mode_usage(day, metric, total) VALUES ('2026-12-23','guestDeals',6), ('2026-12-23','guestGames',1);
      INSERT INTO guest_visits(code, mode, created_at, last_seen) VALUES ('A','live-storytelling',1,99);
      INSERT INTO guest_entries(day, code, requests) VALUES ('2026-12-23','A',2);
    `);
    const at = Date.parse(day + 'T00:00:00+08:00');
    await client.exec(`
      INSERT INTO guest_games(game_id, day, source, identity, codes, title, script_name, seat_count,
        starter_display_name, roster, storyteller_type, started_at, status, ended_at, winner)
      SELECT id, '2026-12-23', 'live-storytelling', 'guest', ARRAY['A'], '线下说书', '暗流涌动', 5,
        '游客', 'human', 'human', ${at}, 'finished', ${at + 1000}, 'good' FROM (VALUES ('old1'), ('old2')) AS ids(id);
    `);
    await applyMigration(client, 42);
    await client.exec(`
      INSERT INTO game_records(game_id, source, guest_archive, status)
        VALUES ('old2', 'live-storytelling', true, 'running');
      INSERT INTO game_archive_events(game_id, id, event_order, payload)
        VALUES ('old2', 'end', 1, '{"kind":"journal","entry":{"id":"j1","seq":1,"day":2,"phase":"day","category":"process",
          "audience":{"kind":"truth"},"event":{"type":"game.ended","winner":"good","reason":"old"}}}');
      INSERT INTO admin_activity(at, mode, space_id, game_id, codes, kind, phase, label, title, seat_count)
        VALUES (${at + 1000}, 'live-storytelling', 'story', 'old2', ARRAY['A'], 'game', '第 2 天', '结算', '旧局', 5);
    `);
    await applyMigration(client, 43);
    expect(await usage.since(day)).toEqual(expect.arrayContaining([
      { day, metric: 'untrackedDeals', total: 4 }, { day, metric: 'untrackedGames', total: 1 },
    ]));
    await migrateAfter(client, 43);
    const archive = createPostgresGameArchiveRepository(db);
    const admin = { kind: 'admin' } as const;
    expect(await archive.detail(admin, 'old1' as GameId)).toMatchObject({
      incomplete: true, status: 'finished', winner: 'good', deal: { scriptName: '暗流涌动', guest: { codes: ['A'] } },
    });
    expect(await archive.detail(admin, 'old2' as GameId)).toMatchObject({
      incomplete: false, startedAt: at, endedAt: at + 1000, status: 'finished', winner: 'good', progress: '第 2 天',
    });
    expect(await archive.events(admin, 'old2' as GameId, { limit: 5 })).toMatchObject({
      items: [{ payload: { kind: 'journal', entry: { day: 2, event: { type: 'game.ended' } } } }],
    });
    const gameId = 'new' as GameId;
    await archive.start({ gameId, source: 'live-storytelling', guestArchive: true, roster: 'human', storytellerType: 'human',
      startedAt: at + 2000, roomId: null, title: '线下说书', participants: [] });
    await archive.update(gameId, { deal: { scriptName: '暗流涌动', seatCount: 5, guest: { identity: 'guest', codes: ['A'] } } });
    const counters = await usage.since(day);
    expect(counters).toContainEqual({ day, metric: 'guestDeals', total: 6 });
    expect(counters.filter(row => row.metric.startsWith('untracked'))).toEqual([]);
    expect((await usage.report({ first: day, last: day }, 0))['live-storytelling']).toMatchObject({
      starts: 3, active: 0, operated: 0, sessions: 1,
    });
  } finally { await client.close(); }
}, 30_000);

it('0020 upgrades the whole migration chain and preserves old results and truth journal', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 20);
    await client.exec(`
      INSERT INTO game_records (game_id, winner, ended_at)
        VALUES ('old-game', 'evil', 3000), ('older-no-snapshot', 'good', 1000);
      INSERT INTO account_game_results (account_id, game_id, role, alignment, won)
        VALUES ('a1', 'old-game', 'imp', 'evil', true),
          ('a2', 'older-no-snapshot', 'washerwoman', 'good', true);
      INSERT INTO game_participants (game_id, seat, account_id, display_name, role, alignment, won, alive)
        VALUES ('old-game', 1, 'a1', '爱丽丝', 'imp', 'evil', true, true);
      INSERT INTO game_journal_entries (game_id, seq, entry)
        VALUES ('old-game', 3, '{"id":"old:j3","seq":3,"day":1,"phase":"day","category":"process",
          "audience":{"kind":"truth"},"event":{"type":"game.ended","winner":"evil","reason":"old"}}');
    `);
    await applyMigration(client, 20);
    await migrateAfter(client, 20);
    const archive = createPostgresGameArchiveRepository(db);
    const viewer = { kind: 'participant', accountId: 'a1' as AccountId } as const;
    const oldGameId = 'old-game' as GameId;
    expect(await archive.detail(viewer, oldGameId)).toMatchObject({
      source: 'result', roomId: null, title: null, startedAt: null, status: 'finished', storytellerType: 'unknown',
      winner: 'evil', endedAt: 3_000, revealed: true, incomplete: true,
      participants: [{ kind: 'player', seat: 1, displayName: '爱丽丝', role: 'imp', accountId: 'a1' }],
    });
    expect(await archive.events(viewer, oldGameId, { limit: 2 })).toMatchObject({
      items: [{ order: 3, payload: { kind: 'journal', entry: { event: { type: 'game.ended' } } } }], nextCursor: null,
    });
    expect(await archive.detail({ kind: 'participant', accountId: 'a2' as AccountId }, 'older-no-snapshot' as GameId))
      .toMatchObject({ participants: [{ seat: null, displayName: null, role: 'washerwoman' }] });
    expect(await createPostgresGameStatsRepository(db).history('a1' as AccountId)).toMatchObject({
      recent: [{ gameId: oldGameId, role: 'imp', endedAt: 3_000, won: true }],
    });
  } finally {
    await client.close();
  }
}, 30_000);

it('0021 upgrades visible positions and existing model diagnostics from 0020', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 21);
    await client.exec(`
      INSERT INTO game_records (game_id, source, started_at, status)
        VALUES ('live', 'room', 1000, 'running');
      INSERT INTO game_archive_participants (game_id, actor_id, kind, actor_type, account_id, seat)
        VALUES ('live', 'player', 'player', 'human', 'player', 1),
          ('live', 'host', 'storyteller', 'human', 'host', null);
      INSERT INTO game_archive_events (game_id, id, event_order, payload, public_payload, deliveries)
        VALUES ('live', 'raw-1', 1, '{"kind":"journal","entry":{"id":"raw-hidden"}}', null, '{}'),
          ('live', 'raw-8', 8, '{"kind":"journal","entry":{"id":"raw-private"}}', null,
            '{"player":{"kind":"journal","entry":{"id":"j1"}}}'),
          ('live', 'raw-9', 9, '{"kind":"journal","entry":{"id":"raw-public"}}',
            '{"kind":"journal","entry":{"id":"public-1"}}', '{}');
      INSERT INTO llm_request_records (attempt_id, request_id, kind, game_id, room_id, actor_id, actor_kind,
        day, task, model, started_at, status, parse_status, execution_status, error)
        VALUES ('attempt', 'req', 'initial', 'live', 'room', 'bot', 'player', 0, 'night', 'model',
          1000, 'failed', 'skipped', 'unknown', '{"code":"http","message":"already saved"}');
    `);
    await applyMigration(client, 21);
    // The current repositories also select columns introduced after this migration.
    await migrateAfter(client, 21);
    const archive = createPostgresGameArchiveRepository(db);
    const human = { kind: 'participant', accountId: 'player' as AccountId } as const;
    const gameId = 'live' as GameId;
    const first = await archive.events(human, gameId, { limit: 1 });
    expect(first).toMatchObject({
      scope: 'visible', items: [{ id: 'visible:1', order: 1, payload: { entry: { id: 'j1' } } }],
      nextCursor: { scope: 'visible', order: 1 },
    });
    expect(await archive.events(human, gameId, { limit: 1, after: first!.nextCursor! })).toMatchObject({
      scope: 'visible', items: [{ id: 'visible:2', order: 2, payload: { entry: { id: 'public-1' } } }],
      nextCursor: null,
    });
    expect(await archive.events({ kind: 'participant', accountId: 'host' as AccountId }, gameId, { limit: 1 }))
      .toMatchObject({ items: [{ id: 'visible:1', payload: { entry: { id: 'public-1' } } }], nextCursor: null });
    expect(await createPostgresLlmRequestRepository(db).detail('attempt')).toMatchObject({
      status: 'failed', error: { code: 'http', message: 'already saved' },
    });
  } finally {
    await client.close();
  }
}, 30_000);

it('0022 preserves known terminal fields and keeps ambiguous historical fields replaceable', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 22);
    await client.exec(`
      INSERT INTO game_records (game_id, source, status, revealed, winner, ended_at, stats_recorded)
        VALUES ('formal', 'room', 'finished', true, 'good', 4900, true);
      INSERT INTO game_archive_participants
        (game_id, actor_id, kind, actor_type, account_id, seat, role, alignment, won, alive)
        VALUES ('formal', 'actor-a', 'player', 'human', 'a', 1, 'washerwoman', 'good', true, true),
          ('formal', 'actor-b', 'player', 'human', 'b', 2, 'drunk', 'good', true, true);
      INSERT INTO game_participants (game_id, seat, account_id, display_name, role, alignment, won, alive)
        VALUES ('formal', 1, 'a', 'A', 'washerwoman', 'good', true, true);
    `);
    await applyMigration(client, 22);
    // The current repository also selects columns introduced after this migration.
    await migrateAfter(client, 22);
    const archive = createPostgresGameArchiveRepository(db);
    const viewer = { kind: 'participant', accountId: 'a' as AccountId } as const;
    const gameId = 'formal' as GameId;
    expect(await archive.detail(viewer, gameId)).toMatchObject({
      participants: [{ role: 'washerwoman', won: true }, { role: null, alive: null }],
    });
    await archive.update(gameId, { status: 'finished', participants: [
      { actorId: 'actor-a', role: 'imp', won: false },
      { actorId: 'actor-b', role: 'imp', alive: false },
    ] });
    expect(await archive.detail(viewer, gameId)).toMatchObject({
      participants: [{ role: 'washerwoman', won: true }, { role: 'imp', alive: false }],
    });
  } finally {
    await client.close();
  }
}, 30_000);

it('0038 回填真人说书人和模拟账号，无法确认房主的历史 AI 联机局保留空值', async () => {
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
    await migrateAfter(client, 38);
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
