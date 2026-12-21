import { readFile } from 'node:fs/promises';
import type { AccountId, GameId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createPostgresGameArchiveRepository, createPostgresLlmRequestRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';

const migration = (name: string) => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

it('upgrades visible positions and existing model diagnostics from 0020', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    for (const { tag } of journal.entries.filter(entry => entry.idx < 21)) await client.exec(await migration(tag));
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
    const upgrade = journal.entries.find(entry => entry.idx === 21);
    expect(upgrade).toBeDefined();
    await client.exec(await migration(upgrade!.tag));
    // The current repositories also select columns introduced after this migration.
    for (const { tag } of journal.entries.filter(entry => entry.idx > 21)) await client.exec(await migration(tag));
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
