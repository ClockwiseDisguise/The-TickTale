import { readFile } from 'node:fs/promises';
import type { AccountId, GameId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createPostgresGameArchiveRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';

const migration = (name: string) => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

it('preserves known terminal fields and keeps ambiguous historical fields replaceable', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    for (const { tag } of journal.entries.filter(entry => entry.idx < 22)) await client.exec(await migration(tag));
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
    const upgrade = journal.entries.find(entry => entry.idx === 22);
    expect(upgrade).toBeDefined();
    await client.exec(await migration(upgrade!.tag));
    // The current repository also selects columns introduced after this migration.
    for (const { tag } of journal.entries.filter(entry => entry.idx > 22)) await client.exec(await migration(tag));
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
