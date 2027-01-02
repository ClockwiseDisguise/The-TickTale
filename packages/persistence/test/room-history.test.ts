import type { GameId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createPostgresRoomHistory, type RoomHistoryRecord } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

it('按发牌证据独立补齐同号联机房，过滤无效资料并按关联档案清理', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 54);
    await client.exec(`INSERT INTO game_records (game_id, room_id, source, guest_archive, started_at, deal) VALUES
      ('account', '123456', 'room', false, 10, '{"scriptName":"暗流涌动","seatCount":5}'),
      ('guest', '123456', 'room', true, 20, '{"scriptName":"混合桌","seatCount":6,"guest":{"identity":"mixed"}}'),
      ('missing', '123456', 'room', false, 21, null),
      ('confirmed', '234567', 'room', false, 18, null),
      ('gap', '234567', 'room', false, 19, null),
      ('story', '123456', 'live-storytelling', false, 22, '{"scriptName":"线下","seatCount":5}'),
      ('invalid', '123456', 'room', false, 23, '{"scriptName":"空桌","seatCount":"x"}')`);
    await client.exec(`INSERT INTO game_archive_participants (game_id, actor_id, kind, actor_type, seat)
      SELECT id, n::text, 'player', 'ai', CASE WHEN id='gap' AND n=5 THEN 6 ELSE n END
      FROM unnest(ARRAY['missing', 'confirmed', 'gap']) id CROSS JOIN generate_series(1,5) n;
      INSERT INTO game_archive_events (game_id, id, event_order, payload)
      SELECT id, 'began', 1, '{"kind":"journal","entry":{"event":{"type":"game.started"}}}'::jsonb
      FROM unnest(ARRAY['confirmed', 'gap']) id`);
    await applyMigration(client, 54);
    const store = createPostgresRoomHistory(db);
    expect(await store.list({ query: '234567' })).toMatchObject({
      total: 1, rooms: [{ gameIds: ['confirmed'], seatCount: 5, scriptName: null }],
    });
    expect(await store.list({ query: '123456', limit: 1 })).toMatchObject({
      total: 2, overview: { games: 2, mixed: 1, guests: 1 },
      rooms: [{ gameIds: ['guest'], createdAt: null, closedAt: null, peakMembers: null, hostDisplayName: null, lastSeen: 20 }],
    });
    expect(await store.list({ query: '暗流' })).toMatchObject({ rooms: [{ gameIds: ['account'] }] });
    await client.exec("DELETE FROM game_records WHERE game_id = 'guest'");
    await store.pruneGuests(100);
    expect(await store.list({})).toMatchObject({ total: 2, overview: { games: 2 } });
    const row: RoomHistoryRecord = {
      instanceId: 'opened', roomId: '456789', status: 'active', title: '新房间', hostDisplayName: '房主',
      starterDisplayName: null, scriptName: null, seatCount: 5, peakMembers: 1, peakGuests: 1, peakAi: 0,
      hasGuests: true, mixed: false, hasAi: false, search: '新房间', createdAt: 100, closedAt: null, lastSeen: 110,
    };
    await store.save(row, []);
    await store.save({ ...row, peakMembers: 5 }, ['missing' as GameId]);
    await store.interruptActive();
    await store.pruneGuests(110);
    expect(await store.list({ kind: 'guest-only' })).toMatchObject({
      total: 1, rooms: [{ status: 'interrupted', gameIds: ['missing'], peakMembers: 5, closedAt: null }],
    });
    await store.pruneGuests(111);
    expect(await store.list({ kind: 'guest' })).toMatchObject({ total: 0 });
  } finally { await client.close(); }
}, 30_000);
