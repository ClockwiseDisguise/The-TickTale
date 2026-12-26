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
    expect(await archive.detail({ kind: 'admin' }, id)).toMatchObject({ starterDisplayName: table.owner.displayName,
      starterUsername: null });
    expect(await archive.detail(viewer, id)).not.toHaveProperty('starterUsername');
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
    const traces = await table.container.llmRequests.list({ gameId: id, limit: 100 });
    expect(traces.items).toContainEqual(expect.objectContaining({ actorKind: 'player', executionStatus: 'accepted',
      parseStatus: 'succeeded', status: 'succeeded', roleId: expect.any(String) }));
    const accepted = traces.items.find(trace => trace.executionStatus === 'accepted')!;
    const detail = await table.container.llmRequests.detail(accepted.attemptId);
    expect(detail?.executionResult).toMatchObject({ accepted: true, operationId: accepted.requestId });
    expect(JSON.parse(detail!.requestBody!)).toMatchObject({ model: 'scripted' });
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
  await recorder.start(room, gameId, room.members[0]!);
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
    version: 1, createdAt: 1, updatedAt: 10 }, gameId, { accountId, displayName: 'A' });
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
    status: 'finished', endedAt: 20, revealed: true, winner: 'good', participants: expect.arrayContaining([expect.objectContaining({ role: 'soldier' })]),
  });
});

const registrationRoom: RoomView = {
  id: '111111' as RoomId, title: '', status: 'playing', hostId: 'host' as AccountId, storyteller: { kind: 'ai' },
  seatCount: 5, memberLimit: 6, spectatorVisibility: 'public',
  members: [{ accountId: 'host' as AccountId, seat: 1, displayName: 'Host', joinedAt: 0 }],
  version: 1, createdAt: 1, updatedAt: 10,
};

it('retries the identical registration after a lost commit acknowledgement', async () => {
  const archive = createInMemoryGameArchiveRepository();
  const gameId = 'registration' as GameId;
  const recorder = createGameArchiveRecorder(archive, () => 20, { info() {}, warn() {}, error() {} });
  const persist = archive.start.bind(archive);
  const start = vi.spyOn(archive, 'start').mockImplementationOnce(async input => {
    await persist(input);
    throw Error('lost acknowledgement');
  });
  await recorder.start(registrationRoom, gameId, registrationRoom.members[0]!);
  expect(start).toHaveBeenCalledTimes(2);
  expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
  expect(await archive.detail({ kind: 'admin' }, gameId)).toMatchObject({ status: 'running' });
  await recorder.dispose();
  expect(await archive.detail({ kind: 'admin' }, gameId)).toMatchObject({ status: 'interrupted', revealed: false });
});

it.each([true, false])('reconciles an uncertain registration during shutdown (committed=%s)', async committed => {
  const archive = createInMemoryGameArchiveRepository();
  const gameId = 'uncertain-registration' as GameId;
  const logger = { info() {}, warn() {}, error: vi.fn() };
  const recorder = createGameArchiveRecorder(archive, () => 20, logger);
  const persist = archive.start.bind(archive);
  const detail = archive.detail.bind(archive);
  const failure = Error('sensitive bind parameters');
  vi.spyOn(archive, 'start').mockImplementation(async input => {
    if (committed) await persist(input);
    throw failure;
  });
  const lookup = vi.spyOn(archive, 'detail').mockRejectedValue(failure);
  await expect(recorder.start(registrationRoom, gameId, registrationRoom.members[0]!)).rejects.toThrow('game archive registration failed');
  recorder.interrupt(gameId);
  await expect(recorder.flush(gameId)).rejects.toThrow('game archive flush failed');
  await expect(recorder.dispose()).rejects.toThrow('game archive flush failed');
  lookup.mockImplementation(detail);
  await recorder.dispose();
  const row = await detail({ kind: 'admin' }, gameId);
  if (committed) expect(row).toMatchObject({ status: 'interrupted', interruptionReason: 'error', endedAt: 20, revealed: false });
  else expect(row).toBeUndefined();
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain(failure.message);
});

it('drains an in-flight registration that committed but never returned confirmation', async () => {
  const archive = createInMemoryGameArchiveRepository();
  const gameId = 'registration-in-flight' as GameId;
  const recorder = createGameArchiveRecorder(archive, () => 20, { info() {}, warn() {}, error() {} });
  const persist = archive.start.bind(archive);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(archive, 'start').mockImplementation(async input => {
    await persist(input);
    await gate;
    throw Error('lost acknowledgement');
  });
  const registration = recorder.start(registrationRoom, gameId, registrationRoom.members[0]!);
  const drain = recorder.flush(gameId);
  release();
  await expect(registration).rejects.toThrow('game archive registration failed');
  expect(await archive.detail({ kind: 'admin' }, gameId)).toMatchObject({ status: 'interrupted', endedAt: 20, revealed: false });
  await drain;
});

it('keeps a trace collection gap pending until the archive marker can be persisted', async () => {
  const repository = createInMemoryGameArchiveRepository();
  const gameId = 'trace-write-gap' as GameId;
  const archive = createGameArchiveRecorder(repository, () => 20, { info() {}, warn() {}, error() {} });
  await archive.start(registrationRoom, gameId, registrationRoom.members[0]!);
  const save = repository.update.bind(repository);
  let unavailable = true;
  vi.spyOn(repository, 'update').mockImplementation(async (id, changes) => {
    if (unavailable && changes.incomplete) throw Error('transient');
    await save(id, changes);
  });
  await archive.markIncomplete(gameId);
  unavailable = false;
  await archive.dispose();
  expect(await repository.detail({ kind: 'admin' }, gameId)).toMatchObject({ incomplete: true });
});
