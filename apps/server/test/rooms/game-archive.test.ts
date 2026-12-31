import { expect, it, vi } from 'vitest';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createInMemoryGameArchiveRepository } from '@ticktale/persistence';
import { clientRequestSchema, PROTOCOL_VERSION, type AccountProfileDto } from '@ticktale/protocol';
import type { RoomView } from '@ticktale/room';
import { createApplication } from '../../src/application/create-application.js';
import { createGameArchiveRecorder } from '../../src/application/records/game-archive-recorder.js';
import { createSinglePlayerService } from '../../src/application/simulator/single-player.js';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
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

it('旅行者离场后复用同一座号，原始战绩仍对应本人', async () => {
  const archive = createInMemoryGameArchiveRepository();
  const recorder = createGameArchiveRecorder(archive, () => 20, { info() {}, warn() {}, error() {} });
  const id = 'reuse-seat' as GameId;
  const accountId = 'first-guest' as AccountId;
  const members = [...registrationRoom.members, { accountId, seat: 6, displayName: '旅人', joinedAt: 1 }];
  await recorder.start({ ...registrationRoom, members }, id, members[0]!);
  const ordinary = { seat: 1, role: 'soldier', alignment: 'good', alive: true } as const;
  recorder.observer.players(id, [ordinary, { seat: 6, role: 'judge', alignment: 'good', alive: true }]);
  recorder.observer.players(id, [ordinary]);
  const replacement = 'latecomer' as AccountId;
  recorder.observer.admitted!(id, { accountId: replacement, seat: 6, displayName: '新旅人' });
  recorder.observer.players(id, [ordinary, { seat: 6, role: 'thief', alignment: 'evil', alive: false }]);
  await recorder.dispose();
  const result = await archive.detail({ kind: 'admin' }, id);
  expect(result?.participants.find(actor => actor.accountId === accountId))
    .toMatchObject({ role: 'judge', alignment: 'good', alive: true, seat: null });
  expect(result?.participants.find(actor => actor.accountId === replacement))
    .toMatchObject({ role: 'thief', alignment: 'evil', alive: false, seat: 6 });
});

it('线下说书撤销并改选后，同一局的管理和说书人复盘只保留新选择', async () => {
  const owner: AccountProfileDto = { id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid',
    avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
    createdAt: 1, recordsVisibility: 'private', tutorialSeen: true, role: 'user' };
  const logger = { info() {}, warn() {}, error: vi.fn() };
  const container = await createAccountContainer(readServerConfig({ TICKTALE_STORAGE: 'memory' }), logger);
  const archive = container.gameArchive;
  let flush: () => Promise<void>;
  const service = createSinglePlayerService({
    storySaves: container.storySaves,
    createRuntime(now, progression) {
      const runtime = createApplication(container, 'session', { ...progression, now, logger, manualClock: true, recordGame: false });
      flush = runtime.archive.flush;
      return runtime;
    },
  });
  try {
    let state = (await service.create(owner, { mode: 'live-storytelling' })).state!;
    const send = async (type: string, fields: object) => {
      const request = clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(),
        type, payload: { roomId: state.snapshot.room.id, ...fields } });
      state = (await service.operate(owner, state.id, { type: 'request', actorId: owner.id, request })).state!;
    };
    const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
    await send('game.start', { configuration: {
      seatCount: 5, script: { id: 'test', name: 'Test', roles, minPlayers: 5, maxPlayers: 15 },
      times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
      rolePresets: roles.map((role, index) => ({ seat: index + 1, role })),
    } });
    const id = state.snapshot.game!.id as GameId;
    const answer = (seat: number) => send('decision.answer', { decisionId: state.snapshot.game!.decisions[0]!.id, answer: [seat] });
    const undo = async () => {
      state = (await service.operate(owner, state.id, { type: 'undo', step: state.liveUndo!.at(-1)!.step,
        expectedVersion: state.liveSave!.version })).state!;
    };
    const admin = { kind: 'admin' } as const;
    const read = async () => {
      await flush();
      return Promise.all([admin, { kind: 'participant', accountId: owner.id as AccountId } as const].map(async viewer =>
        (await archive.events(viewer, id, { limit: 200 }))!.items.flatMap(({ payload }) => {
          if (payload.kind !== 'journal') return [];
          const event = payload.entry.event;
          return event.type === 'choice.made' && event.chooserSeat === 4 ? [event.selection] : [];
        })));
    };
    await send('game.command', { command: { type: 'enterNight' } });
    await answer(2);
    const first = [[{ seats: [2] }], [{ seats: [2] }]];
    expect(await read()).toEqual(first);
    vi.spyOn(container.storySaves!, 'put').mockResolvedValueOnce('conflict');
    await expect(undo()).rejects.toMatchObject({ code: 'version-conflict' });
    expect(await read()).toEqual(first);

    const replace = vi.spyOn(archive, 'rewindLiveGame').mockRejectedValueOnce(Error('transient'));
    await undo();
    expect(replace).toHaveBeenCalledTimes(2);
    expect(state.snapshot.game!.id).toBe(id);
    expect(await read()).toEqual([[], []]);
    await answer(3);
    expect(await read()).toEqual([[{ seats: [3] }], [{ seats: [3] }]]);
    expect(await archive.detail(admin, id)).toMatchObject({ status: 'running', incomplete: false });

    replace.mockClear().mockRejectedValue(Error('storage unavailable'));
    await undo();
    expect(replace).toHaveBeenCalledTimes(3);
    expect(await archive.detail(admin, id)).toMatchObject({ status: 'running', incomplete: true });
  } finally { await service.dispose(); await container.close(); }
});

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
