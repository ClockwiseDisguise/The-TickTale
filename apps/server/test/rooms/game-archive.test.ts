import { expect, it, vi } from 'vitest';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createInMemoryGameArchiveRepository } from '@ticktale/persistence';
import type { RoomView } from '@ticktale/room';
import { createGameArchiveRecorder } from '../../src/application/records/game-archive-recorder.js';
import { createQualityTable } from '../support/room-ai-quality-fixture.js';

it('archives the exact seat stream, public chat and fixed storyteller while interrupted', async () => {
  const table = await createQualityTable({ roles: ['soldier', 'slayer', 'monk', 'poisoner', 'imp'], humanSeats: [1, 2] });
  try {
    const archive = table.container.gameArchive;
    const seat = table.humans.get(1)!;
    const viewer = { kind: 'participant', accountId: seat.id as AccountId } as const;
    const id = (await table.game()).id as GameId;
    expect(await archive.detail(viewer, id)).toMatchObject({ source: 'room', roster: 'mixed', status: 'running' });
    await table.until(game => game.lifecycle === 'ready' && !game.busy, 'setup');
    await table.command('enterNight');
    await table.until(game => game.phase === 'night' && !game.busy, 'night');
    await table.command('enterDay');
    await table.until(game => game.phase === 'day' && !game.busy, 'day');
    const live = await table.send(seat, 'session.journal', { afterOffset: 0, epoch: (await table.game(seat)).journalEpoch }) as { entries: unknown[] };
    await table.send(seat, 'chat.send', { channel: 'public', body: 'public body' });
    await table.send(seat, 'chat.send', { channel: 'direct', peerAccountId: table.seatIds.get(2), body: 'private' });
    await table.close();
    expect(await archive.detail(viewer, id)).toMatchObject({ status: 'interrupted', revealed: false });
    const visible = await archive.events(viewer, id, { limit: 200 });
    const journals = visible!.items.flatMap(({ payload }) => payload.kind === 'journal' ? [payload.entry] : []);
    expect(journals.slice(0, live.entries.length)).toEqual(live.entries);
    expect(live.entries.length).toBeGreaterThan(0);
    expect(visible!.items.map(row => row.payload)).toContainEqual(expect.objectContaining({ kind: 'chat', entry: expect.objectContaining({ body: 'public body' }) }));
    const full = await archive.events({ kind: 'admin' }, id, { limit: 200 });
    expect(full!.items.flatMap(row => row.payload.kind === 'chat' ? [row.payload.entry.body] : [])).not.toContain('private');
    expect(await archive.detail({ kind: 'participant', accountId: table.owner.id as AccountId }, id)).toMatchObject({ storytellerType: 'human' });
  } finally { await table.close(); }
});

it('serializes retries and drains in-flight writes before interruption, preserving gaps and safe diagnostics', async () => {
  const archive = createInMemoryGameArchiveRepository();
  const gameId = 'retry-game' as GameId, roomId = '123456' as RoomId, accountId = 'host' as AccountId;
  const logger = { info() {}, warn() {}, error: vi.fn() };
  const recorder = createGameArchiveRecorder(archive, () => 20, logger);
  const room: RoomView = { id: roomId, status: 'playing', title: 'retry', hostId: accountId, storyteller: { kind: 'human', accountId },
    seatCount: 5, memberLimit: 6, spectatorVisibility: 'public', members: [{ accountId, seat: null, displayName: 'Host', joinedAt: 0 }],
    version: 1, createdAt: 1, updatedAt: 10 };
  await recorder.start(room, gameId);
  const emit = (seq: number) => {
    const entry = { seq, at: 10, body: 'body ' + seq, sender: { accountId, displayName: 'Host' } };
    recorder.chat({ gameId, roomId, channel: 'public', seatRecipients: [], recipients: [accountId], entry,
      publication: { kind: 'chat', entry, id: 'chat-' + seq, publishOrder: seq, day: 1, phase: 'day', from: 1 } });
  };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = archive.upsertEvents.bind(archive);
  const writes: string[] = [];
  const failure = new Error('sensitive bind parameters');
  vi.spyOn(archive, 'upsertEvents').mockImplementation(async (id, events) => {
    const eventId = events[0]!.id;
    writes.push(eventId);
    await gate;
    if (eventId === 'chat-1' && writes.length === 1 || eventId === 'chat-2') throw failure;
    await first(id, events);
  });
  emit(1); emit(2); emit(3);
  const closing = recorder.dispose();
  await Promise.resolve();
  expect((await archive.detail({ kind: 'admin' }, gameId))?.status).toBe('running');
  expect(writes).toEqual(['chat-1']);
  release();
  await closing;
  expect(writes).toEqual(['chat-1', 'chat-1', 'chat-2', 'chat-2', 'chat-2', 'chat-3']);
  expect(await archive.detail({ kind: 'admin' }, gameId)).toMatchObject({ status: 'interrupted', endedAt: 20, revealed: false, incomplete: true });
  expect((await archive.events({ kind: 'admin' }, gameId, { limit: 10 }))?.items.map(row => row.id)).toEqual(['chat-1', 'chat-3']);
  expect(logger.error.mock.calls).toEqual([['game archive write failed (game retry-game)']]);
});

it('retries a known terminal result at shutdown after an extended storage outage', async () => {
  const archive = createInMemoryGameArchiveRepository();
  const recorder = createGameArchiveRecorder(archive, () => 20, { info() {}, warn() {}, error() {} });
  const gameId = 'terminal-retry' as GameId, accountId = 'human' as AccountId;
  await recorder.start({ id: '111111' as RoomId, title: '', status: 'playing', hostId: accountId, storyteller: { kind: 'ai' },
    seatCount: 5, memberLimit: 6, spectatorVisibility: 'public', members: [{ accountId, seat: 1, displayName: 'A', joinedAt: 0 }],
    version: 1, createdAt: 1, updatedAt: 10 }, gameId);
  const persist = archive.update.bind(archive);
  let available = false;
  vi.spyOn(archive, 'update').mockImplementation(async (id, changes) => {
    if (!available && changes.status === 'finished') throw Error('temporarily unavailable');
    await persist(id, changes);
  });
  await recorder.finish({ gameId, reason: 'ended', endedAt: 12, winner: 'good', revealed: true, journal: [],
    players: [{ accountId, seat: 1, displayName: 'A', role: 'soldier', alignment: 'good', alive: true, won: true }] });
  available = true;
  await recorder.dispose();
  expect(await archive.detail({ kind: 'participant', accountId }, gameId)).toMatchObject({
    status: 'finished', endedAt: 12, revealed: true, winner: 'good', participants: expect.arrayContaining([expect.objectContaining({ role: 'soldier' })]),
  });
});
