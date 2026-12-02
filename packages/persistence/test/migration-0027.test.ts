import { readFile } from 'node:fs/promises';
import type { GameId, RoomId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createPostgresLlmRequestRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';

const migration = (name: string) => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

it('keeps historical llm_request_records provider null and stores provider for new attempts after upgrading', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    for (const { tag } of journal.entries.filter(entry => entry.idx < 27)) await client.exec(await migration(tag));
    await client.exec(`INSERT INTO game_records
      (game_id, room_id, title, source, roster, storyteller_type, started_at, status, revealed, incomplete) VALUES
      ('g1', 'r1', '测试对局', 'room', 'mixed', 'ai', 1000, 'running', false, false)`);
    await client.exec(`INSERT INTO llm_request_records
      (attempt_id, request_id, kind, game_id, room_id, actor_id, actor_kind, day, task, model, started_at, status, parse_status, execution_status, expired) VALUES
      ('old-attempt', 'req-old', 'initial', 'g1', 'r1', 'storyteller', 'storyteller', 1, 'storyteller', 'deepseek-flash', 1001, 'succeeded', 'succeeded', 'accepted', false)`);

    for (const { tag } of journal.entries.filter(entry => entry.idx === 27)) await client.exec(await migration(tag));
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
