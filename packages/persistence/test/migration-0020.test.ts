import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import type { AccountId, GameId } from '@ticktale/core';
import * as persistence from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';

const migration = (name: string) => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

it('upgrades the whole migration chain and preserves old results and truth journal', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    for (const { tag } of journal.entries.filter(entry => entry.idx < 20)) await client.exec(await migration(tag));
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
    const archiveMigration = journal.entries.find(entry => entry.idx === 20);
    expect(archiveMigration).toBeDefined();
    for (const { tag } of journal.entries.filter(entry => entry.idx >= 20)) await client.exec(await migration(tag));
    const archive = persistence.createPostgresGameArchiveRepository(db);
    const viewer = { kind: 'participant', accountId: 'a1' as AccountId } as const;
    const oldGameId = 'old-game' as GameId;
    expect(await archive.detail(viewer, oldGameId)).toMatchObject({
      source: 'legacy', roomId: null, title: null, startedAt: null, status: 'finished', storytellerType: 'unknown',
      winner: 'evil', endedAt: 3_000, revealed: true, incomplete: true,
      participants: [{ kind: 'player', seat: 1, displayName: '爱丽丝', role: 'imp', accountId: 'a1' }],
    });
    expect(await archive.events(viewer, oldGameId, { limit: 2 })).toMatchObject({
      items: [{ order: 3, payload: { kind: 'journal', entry: { event: { type: 'game.ended' } } } }], nextCursor: null,
    });
    expect(await archive.detail({ kind: 'participant', accountId: 'a2' as AccountId }, 'older-no-snapshot' as GameId))
      .toMatchObject({ participants: [{ seat: null, displayName: null, role: 'washerwoman' }] });
    expect(await persistence.createPostgresGameStatsRepository(db).history('a1' as AccountId)).toMatchObject({
      recent: [{ gameId: oldGameId, role: 'imp', endedAt: 3_000, won: true }],
    });
  } finally {
    await client.close();
  }
}, 30_000);
