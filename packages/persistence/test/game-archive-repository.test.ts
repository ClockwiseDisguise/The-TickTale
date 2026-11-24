import type {
  GameArchiveEventInput, GameArchiveRepository, GameArchiveStart, GameArchiveViewer,
  LlmRequestRepository, LlmRequestStart,
} from '@ticktale/accounts';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as persistence from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const gameId = 'mixed-game' as GameId;
const roomId = 'archive-room' as RoomId;
const human = 'human-1' as AccountId;
const stranger = 'human-2' as AccountId;
const storyteller = 'human-st' as AccountId;
const asAdmin = { kind: 'admin' } as const;
const viewer = (accountId: AccountId): GameArchiveViewer => ({ kind: 'participant', accountId });

const mixed: GameArchiveStart = {
  gameId, roomId, title: '混合对局', source: 'room', startedAt: 1_000, roster: 'mixed', storytellerType: 'human',
  participants: [
    { actorId: 'human-1', kind: 'player', actorType: 'human', accountId: human, seat: 1, displayName: '玩家' },
    { actorId: 'ai-1', kind: 'player', actorType: 'ai', accountId: null, seat: 2, displayName: 'AI' },
    { actorId: 'human-st', kind: 'storyteller', actorType: 'human', accountId: storyteller, seat: null, displayName: '说书人' },
  ],
};

const privateEvent: GameArchiveEventInput = {
  id: 'private', order: 1,
  payload: { kind: 'journal', entry: {
    id: 'raw-8', seq: 8, day: 1, phase: 'night', category: 'ability', audience: { kind: 'seat', seat: 1 },
    actionId: 'actual-secret', event: { type: 'choice.made', chooserSeat: 1, displayRole: 'drunk', choiceKind: 'role', selection: { role: 'imp' } },
  } },
  deliveries: [{ accountId: human, payload: { kind: 'journal', entry: {
    id: 'j1', seq: 1, day: 1, phase: 'night', category: 'ability', audience: { kind: 'seat', seat: 1 },
    event: { type: 'choice.made', chooserSeat: 1, displayRole: 'fortune-teller', choiceKind: 'role', selection: { role: 'imp' } },
  } } }],
};

const truthEvent: GameArchiveEventInput = {
  id: 'truth', order: 2,
  payload: { kind: 'journal', entry: {
    id: 'raw-9', seq: 9, day: 1, phase: 'night', category: 'process', audience: { kind: 'truth' },
    event: { type: 'game.started' },
  } },
};
const chat = {
  kind: 'chat', entry: { seq: 1, at: 1_250, sender: { accountId: human, displayName: '玩家' }, body: '公开消息' },
} as const;

function archiveContract(repository: () => GameArchiveRepository) {
  it('uses participation and the exact delivered projection until the truth is revealed', async () => {
    const archive = repository();
    await archive.start(mixed);
    await archive.update(gameId, { participants: [
      { actorId: 'ai-1', role: 'imp', alignment: 'evil', alive: true, won: false },
      { actorId: 'human-1', role: 'drunk', alignment: 'good', alive: true, won: true },
    ] });
    await archive.upsertEvents(gameId, [privateEvent, truthEvent]);
    const query = { limit: 10 };

    expect((await archive.list(viewer(stranger), query)).items).toEqual([]);
    expect(await archive.detail(viewer(stranger), gameId)).toBeUndefined();
    expect(await archive.events(viewer(stranger), gameId, query)).toBeUndefined();
    expect((await archive.list(viewer(storyteller), query)).items.map(row => row.gameId)).toEqual([gameId]);
    expect(await archive.detail(viewer(human), gameId)).toMatchObject({ participants: [
      { actorId: 'human-1', role: null, alignment: null, won: null, alive: null },
      { actorId: 'ai-1', role: null, alignment: null, won: null, alive: null },
      { actorId: 'human-st', role: null, alignment: null, won: null, alive: null },
    ] });
    expect(await archive.events(viewer(human), gameId, query)).toEqual({
      scope: 'visible',
      items: [{ id: 'visible:1', order: 1, payload: privateEvent.deliveries![0]!.payload }], nextCursor: null,
    });
    expect((await archive.events(viewer(storyteller), gameId, query))?.items).toEqual([]);
    expect((await archive.events(asAdmin, gameId, query))?.items.map(row => row.payload)).toEqual([
      privateEvent.payload, truthEvent.payload,
    ]);
    expect((await archive.detail(asAdmin, gameId))?.participants[1]?.role).toBe('imp');

    await archive.update(gameId, { status: 'interrupted', endedAt: 1_500, revealed: true });
    expect(await archive.detail(viewer(human), gameId)).toMatchObject({ status: 'interrupted', revealed: false });
    expect((await archive.events(viewer(human), gameId, query))?.items.map(row => row.id)).toEqual(['visible:1']);
    await archive.update(gameId, { status: 'finished', winner: 'good', endedAt: 1_900, revealed: true });
    expect(await archive.detail(viewer(human), gameId)).toMatchObject({ status: 'finished', winner: 'good', revealed: true });
    expect((await archive.events(viewer(human), gameId, query))?.items.map(row => row.payload)).toEqual([
      privateEvent.payload, truthEvent.payload,
    ]);
  });

  it('keeps first snapshots stable and merges subsequent event visibility idempotently', async () => {
    const archive = repository();
    await expect(archive.upsertEvents(gameId, [privateEvent])).rejects.toThrow();
    await archive.start(mixed);
    await archive.start({ ...mixed, title: '重复开始', participants: [] });
    await archive.upsertEvents(gameId, [privateEvent, {
      id: 'public-chat', order: 3, payload: chat, publicPayload: chat,
    }]);
    await archive.upsertEvents(gameId, [privateEvent, {
      ...privateEvent, payload: truthEvent.payload, deliveries: [{ accountId: storyteller, payload: privateEvent.deliveries![0]!.payload }],
    }]);
    expect((await archive.events(asAdmin, gameId, { limit: 10 }))?.items.map(row => row.payload)).toEqual([
      privateEvent.payload, chat,
    ]);
    expect((await archive.events(viewer(storyteller), gameId, { limit: 10 }))?.items.map(row => row.id)).toEqual([
      'visible:1', 'visible:2',
    ]);
    await archive.update(gameId, { status: 'finished', winner: 'good', endedAt: 1_900, revealed: true, incomplete: true });
    await archive.update(gameId, { status: 'interrupted', endedAt: 9_999, winner: 'evil', revealed: false, incomplete: false });
    await archive.start(mixed);
    expect(await archive.interruptRunning(3_000)).toBe(0);
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({
      title: '混合对局', status: 'finished', winner: 'good', endedAt: 1_900, revealed: true, incomplete: true,
    });
  });

  it('pages visible events after filtering and keeps tied archive pages stable across interruption', async () => {
    const archive = repository();
    await archive.start(mixed);
    await archive.upsertEvents(gameId, [privateEvent, truthEvent, { id: 'chat', order: 3, payload: chat, publicPayload: chat }]);
    const first = await archive.events(viewer(human), gameId, { limit: 1 });
    expect(first?.items.map(row => row.id)).toEqual(['visible:1']);
    expect(first?.nextCursor).toEqual({ scope: 'visible', order: 1 });
    expect(await archive.events(viewer(human), gameId, { limit: 1, after: first!.nextCursor! })).toMatchObject({
      scope: 'visible', items: [{ id: 'visible:2', order: 2, payload: chat }], nextCursor: null,
    });

    for (const id of ['ai-A', 'ai-Z']) {
      await archive.start({
        ...mixed, gameId: id as GameId, source: 'simulation', roster: 'ai', storytellerType: 'ai',
        participants: [{ actorId: 'ai-player', actorType: 'ai', kind: 'player', accountId: null, seat: 1, displayName: 'AI' }],
      });
    }
    await expect(archive.start({
      ...mixed, gameId: 'ai-with-account' as GameId, roster: 'ai',
      participants: [{ actorId: 'ai', actorType: 'ai', kind: 'player', accountId: stranger, seat: 1, displayName: 'AI' }],
    })).rejects.toThrow();
    expect(await archive.detail(asAdmin, 'ai-with-account' as GameId)).toBeUndefined();
    const firstList = await archive.list(asAdmin, { limit: 1, roster: 'ai', source: 'simulation', storytellerType: 'ai' });
    expect(firstList.items.map(row => row.gameId)).toEqual(['ai-Z']);
    expect(await archive.interruptRunning(3_000)).toBe(3);
    const nextList = await archive.list(asAdmin, { limit: 1, after: firstList.nextCursor!, roster: 'ai', status: 'interrupted' });
    expect(nextList.items).toMatchObject([{ gameId: 'ai-A', status: 'interrupted', endedAt: 3_000, revealed: false }]);
    expect(nextList.nextCursor).toBeNull();
  });

  it('keeps existing viewer-local positions stable when an earlier raw event is delivered later', async () => {
    const archive = repository();
    await archive.start(mixed);
    const delayed = { ...truthEvent, id: 'raw-secret-1', order: 1 };
    await archive.upsertEvents(gameId, [
      delayed,
      { ...privateEvent, id: 'raw-secret-8', order: 8 },
      { id: 'chat-100', order: 100, payload: chat, publicPayload: chat },
    ]);
    const first = await archive.events(viewer(human), gameId, { limit: 1 });
    expect(first).toMatchObject({
      scope: 'visible', items: [{ id: 'visible:1', order: 1 }], nextCursor: { scope: 'visible', order: 1 },
    });
    expect(await archive.events(viewer(human), gameId, { limit: 1, after: { scope: 'full', order: 99 } })).toEqual(first);
    await archive.upsertEvents(gameId, [{
      ...delayed,
      deliveries: [{ accountId: human, payload: privateEvent.deliveries![0]!.payload }],
    }]);
    const rest = await archive.events(viewer(human), gameId, { limit: 3, after: first!.nextCursor! });
    expect(rest).toMatchObject({
      scope: 'visible',
      items: [
        { id: 'visible:2', order: 2, payload: chat },
        { id: 'visible:3', order: 3, payload: privateEvent.deliveries![0]!.payload },
      ],
      nextCursor: null,
    });
    expect(await archive.events(viewer(human), gameId, { limit: 1 })).toEqual(first);

    await archive.update(gameId, { status: 'finished', revealed: true });
    expect(await archive.events(viewer(human), gameId, { limit: 1, after: first!.nextCursor! })).toMatchObject({
      scope: 'full', items: [{ id: 'raw-secret-1', order: 1 }], nextCursor: { scope: 'full', order: 1 },
    });
  });

  it('keeps finished time open until a genuine terminal update supplies it', async () => {
    const archive = repository();
    await archive.start(mixed);
    await archive.update(gameId, { status: 'interrupted', endedAt: 5_000 });
    await archive.update(gameId, { status: 'finished' });
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({ status: 'finished', endedAt: null, winner: null });
    await archive.update(gameId, {
      status: 'interrupted', endedAt: 5_100, winner: 'evil',
      participants: [{ actorId: 'human-1', role: 'imp' }],
    });
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({
      status: 'finished', endedAt: null, winner: null, participants: [{ role: null }, {}, {}],
    });
    await archive.update(gameId, {
      endedAt: 4_900, winner: 'good', participants: [{ actorId: 'human-1', role: 'washerwoman' }],
    });
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({
      status: 'finished', endedAt: 4_900, winner: 'good', participants: [{ role: 'washerwoman' }, {}, {}],
    });
  });
}

const prompt: LlmRequestStart = {
  attemptId: 'attempt-a', requestId: 'request-1', kind: 'initial', gameId, roomId, actorId: 'ai-1', actorKind: 'player', seat: 2,
  day: 1, task: 'night', model: 'model-a', startedAt: 1_000, requestBody: '{ "secretContext": "only in detail" }\n',
};

function llmContract(repository: () => LlmRequestRepository, archive: () => GameArchiveRepository) {
  it('lists independent attempt metadata and preserves exact bodies only in detail', async () => {
    const requests = repository();
    await archive().start(mixed);
    await requests.start(prompt);
    await requests.start({ ...prompt, attemptId: 'attempt-b', kind: 'repair' });
    await requests.start({ ...prompt, requestBody: 'duplicate' });
    await requests.complete(prompt.attemptId, {
      status: 'failed', completedAt: 1_012, durationMs: 12, responseBody: 'upstream plain text\u0000\n',
      responseText: 'returned value', usage: { inputTokens: 3, outputTokens: 1 },
      error: { code: 'http', message: 'diagnostic\u0000\ud800' },
    });
    await requests.setOutcome(prompt.attemptId, {
      parseStatus: 'failed', executionStatus: 'rejected', parsedResult: { reason: 'invalid' },
      executionResult: { rejection: 'stale' },
    });
    await requests.complete(prompt.attemptId, { status: 'succeeded', completedAt: 2_000, responseBody: 'duplicate' });
    await requests.setOutcome(prompt.attemptId, { executionStatus: 'accepted', executionResult: 'duplicate' });
    const page = await requests.list({ limit: 1, gameId, actorId: 'ai-1', seat: 2, task: 'night', model: 'model-a' });
    expect(page.items).toMatchObject([{ attemptId: 'attempt-b', requestId: 'request-1', status: 'pending', executionStatus: 'unknown' }]);
    const next = await requests.list({ limit: 1, after: page.nextCursor!, status: 'failed', startedFrom: 1_000, startedTo: 1_000 });
    expect(next.items).toMatchObject([{ attemptId: 'attempt-a', status: 'failed', parseStatus: 'failed', executionStatus: 'rejected' }]);
    expect(next.nextCursor).toBeNull();
    for (const field of ['requestBody', 'responseBody', 'responseText', 'parsedResult', 'executionResult', 'error']) {
      expect(next.items[0]).not.toHaveProperty(field);
    }
    expect(await requests.detail(prompt.attemptId)).toMatchObject({
      requestBody: prompt.requestBody, responseBody: 'upstream plain text\u0000\n', responseText: 'returned value',
      parsedResult: { reason: 'invalid' }, executionResult: { rejection: 'stale' }, error: { code: 'http', message: 'diagnostic\u0000\ud800' },
    });
  });

  it('expires bodies at seven days and prevents late writes from resurrecting them', async () => {
    const requests = repository();
    await archive().start(mixed);
    await requests.start(prompt);
    const sevenDays = 7 * 24 * 60 * 60 * 1_000;
    expect(await requests.expireBodies(prompt.startedAt + sevenDays - 1)).toBe(0);
    expect(await requests.expireBodies(prompt.startedAt + sevenDays)).toBe(1);
    await requests.complete(prompt.attemptId, {
      status: 'succeeded', completedAt: 2_000, responseBody: 'late', responseText: 'late', error: { code: 'late' },
    });
    await requests.setOutcome(prompt.attemptId, {
      parseStatus: 'succeeded', parsedResult: 'late', executionStatus: 'cancelled', executionResult: 'late',
    });
    expect(await requests.detail(prompt.attemptId)).toMatchObject({
      status: 'succeeded', parseStatus: 'succeeded', executionStatus: 'cancelled', expired: true,
      requestBody: null, responseBody: null, responseText: null, parsedResult: null, executionResult: null, error: null,
    });
    expect(await requests.expireBodies(prompt.startedAt + sevenDays + 1)).toBe(0);
    expect(await archive().detail(asAdmin, gameId)).toBeDefined();
  });
}

describe('in-memory game archives and requests', () => {
  let archive: GameArchiveRepository;
  let requests: LlmRequestRepository;
  beforeEach(() => {
    expect(persistence.createInMemoryGameArchiveRepository, 'archive factory is available').toBeTypeOf('function');
    expect(persistence.createInMemoryLlmRequestRepository, 'trace factory is available').toBeTypeOf('function');
    archive = persistence.createInMemoryGameArchiveRepository();
    requests = persistence.createInMemoryLlmRequestRepository(archive);
  });
  archiveContract(() => archive);
  llmContract(() => requests, () => archive);
});

describe('PostgreSQL game archives and requests', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  let archive: GameArchiveRepository;
  let requests: LlmRequestRepository;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => {
    expect(persistence.createPostgresGameArchiveRepository, 'archive factory is available').toBeTypeOf('function');
    expect(persistence.createPostgresLlmRequestRepository, 'trace factory is available').toBeTypeOf('function');
    await database.client.exec('TRUNCATE game_records CASCADE');
    archive = persistence.createPostgresGameArchiveRepository(database.db);
    requests = persistence.createPostgresLlmRequestRepository(database.db);
  });
  afterAll(async () => { await database?.client.close(); });
  archiveContract(() => archive);
  llmContract(() => requests, () => archive);
});
