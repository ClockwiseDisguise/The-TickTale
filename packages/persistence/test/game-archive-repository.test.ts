import type {
  GameArchiveEventInput, GameArchiveRepository, GameArchiveStart, GameArchiveViewer, GameResult, GameStatsRepository,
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

function archiveContract(repository: () => GameArchiveRepository, statsRepository: () => GameStatsRepository) {
  it('发牌后跨身份入座仍能按房号查到混合局，重复接纳不重复计数', async () => {
    const archive = repository();
    for (const guestFirst of [false, true]) {
      const id = (guestFirst ? 'guest-start' : 'account-start') as GameId;
      await archive.start({ ...mixed, gameId: id, guestArchive: guestFirst });
      await archive.update(id, { deal: { scriptName: '暗流涌动', seatCount: 5,
        ...(guestFirst && { guest: { identity: 'guest', codes: ['FIRST'] } }) } });
      const admission = { accountId: stranger, seat: 6, displayName: '旅人',
        ...(!guestFirst && { guest: true, guestCode: 'LATE' }) };
      await archive.update(id, { admission });
      await archive.update(id, { admission });
      expect(await archive.detail(viewer(human), id)).toBeUndefined();
      expect((await archive.detail(asAdmin, id))?.deal?.guest).toEqual({
        identity: 'mixed', codes: [guestFirst ? 'FIRST' : 'LATE'],
      });
    }
    for (const identity of ['all', 'mixed', 'with-guests'] as const) {
      expect((await archive.list(asAdmin, { identity, roomId, limit: 10 })).items).toHaveLength(2);
    }
  });

  it('中途复用座号按账号分开交付，重试入座不重置已收到的事件', async () => {
    const archive = repository();
    await archive.start(mixed);
    await archive.upsertEvents(gameId, [privateEvent]);
    const admission = { accountId: stranger, seat: 1, displayName: '旅人' };
    await archive.update(gameId, { admission });
    await archive.upsertEvents(gameId, [{ ...privateEvent, id: 'second', order: 2,
      deliveries: privateEvent.deliveries!.map(entry => ({ ...entry, accountId: stranger })) }]);
    await archive.update(gameId, { admission });
    expect((await archive.detail(asAdmin, gameId))?.participants).toEqual(expect.arrayContaining([
      expect.objectContaining({ seat: null, accountId: human }), expect.objectContaining({ seat: 1, accountId: stranger }),
    ]));
    for (const account of [human, stranger]) expect((await archive.events(viewer(account), gameId, { limit: 10 }))?.items).toHaveLength(1);
    await archive.update(gameId, { admission: { accountId: 'guest-1' as AccountId, seat: 3, displayName: '游客', guest: true } });
    expect(await archive.detail(viewer(human), gameId)).toBeUndefined();
    expect(await archive.detail(viewer(stranger), gameId)).toBeUndefined();
  });

  it('游客与账号共用归档，游客局即使已揭示也仅供管理查看，到期不误删账号局', async () => {
    const archive = repository();
    const other = 'ordinary' as GameId;
    await archive.start({ ...mixed, guestArchive: true });
    await archive.start({ ...mixed, gameId: other });
    await archive.upsertEvents(gameId, [privateEvent, truthEvent]);
    for (const id of [gameId, other]) await archive.update(id, { status: 'finished', endedAt: 1200, revealed: true });
    expect((await archive.detail(asAdmin, gameId))?.participants).toHaveLength(3);
    expect((await archive.events(asAdmin, gameId, { limit: 10 }))?.items).toHaveLength(2);
    expect((await archive.list(asAdmin, { limit: 10, identity: 'account' })).items.map(row => row.gameId)).toEqual([other]);
    expect((await archive.list(viewer(human), { limit: 10 })).items.map(row => row.gameId)).toEqual([other]);
    expect(await archive.detail(viewer(human), gameId)).toBeUndefined();
    expect(await archive.events(viewer(human), gameId, { limit: 10 })).toBeUndefined();
    await archive.pruneGuests(1201);
    expect(await archive.events(asAdmin, gameId, { limit: 10 })).toBeUndefined();
    expect(await archive.detail(asAdmin, gameId)).toBeUndefined();
    expect(await archive.detail(asAdmin, other)).toBeDefined();
  });

  it('按开局人昵称检索，未入座的房主不因此获得复盘权限', async () => {
    const archive = repository();
    await archive.start({ ...mixed, storytellerType: 'ai', participants: mixed.participants.slice(0, 2),
      starter: { accountId: stranger, displayName: '小镇房主' } });
    await archive.update(gameId, { status: 'finished', endedAt: 1200, revealed: true });
    const query = { limit: 5, query: '房主' };
    expect((await archive.list(asAdmin, query)).items).toMatchObject([{ gameId, starterDisplayName: '小镇房主' }]);
    expect(await archive.detail(viewer(stranger), gameId)).toBeUndefined();
    expect(await archive.detail(viewer(human), gameId)).not.toHaveProperty('starterDisplayName');
    expect((await archive.list(viewer(human), query)).items).toEqual([]);
  });

  it('区分线下说书和模拟，房间号、标题与对局编号可检索且不扩大查看权限', async () => {
    const archive = repository();
    const seat = { ...mixed.participants[0]!, actorType: 'simulated' as const, accountId: null };
    await archive.start({ ...mixed, source: 'live-storytelling', participants: [seat, mixed.participants[2]!] });
    await archive.start({ ...mixed, gameId: 'other' as GameId, source: 'simulation', roomId: null, title: '其他' });
    for (const query of ['ARCHIVE-room', '混合', 'mixed-game']) {
      expect((await archive.list(asAdmin, { limit: 5, query })).items).toMatchObject([{ gameId, source: 'live-storytelling' }]);
      expect((await archive.list(viewer(stranger), { limit: 5, query })).items).toEqual([]);
    }
    expect((await archive.list(asAdmin, { limit: 5, source: 'simulation' })).items).toMatchObject([{ gameId: 'other' }]);
  });

  it('admits a simulation controller only in simulations', async () => {
    const archive = repository();
    const controller = { ...mixed.participants[2]!, kind: 'controller' as const };
    await expect(archive.start({ ...mixed, participants: [controller] })).rejects.toThrow();
    await archive.start({ ...mixed, source: 'simulation', participants: [controller] });
    expect(await archive.detail(viewer(storyteller), gameId)).toMatchObject({ participants: [{ kind: 'controller' }] });
  });

  it('线下说书撤销时原子替换完整事件、实际送达顺序和玩家状态，后续可复用事件编号', async () => {
    const archive = repository();
    await archive.start({ ...mixed, source: 'live-storytelling' });
    await archive.update(gameId, { status: 'interrupted', interruptionReason: 'save-switch', endedAt: 1500,
      participants: [{ actorId: human, role: 'imp', alignment: 'evil', alive: false }] });
    await archive.upsertEvents(gameId, [privateEvent, truthEvent, { id: 'removed', order: 3, payload: chat, publicPayload: chat }]);
    const changed = { ...truthEvent, id: privateEvent.id, order: 1 };
    const players = [{ actorId: human, role: 'drunk', alignment: 'good', alive: true }] as const;
    await expect(archive.rewindLiveGame(gameId, [changed, { ...truthEvent, order: 1 }], players)).rejects.toThrow();
    const read = async (as: GameArchiveViewer) => (await archive.events(as, gameId, { limit: 10 }))!.items;
    expect((await read(asAdmin)).map(event => event.id)).toEqual(['private', 'truth', 'removed']);
    expect((await archive.detail(asAdmin, gameId))?.participants[0]).toMatchObject({ role: 'imp', alive: false });
    const prefix = [changed, { id: 'new', order: 2, payload: chat, publicPayload: chat },
      { ...changed, deliveries: [{ accountId: human, payload: truthEvent.payload }] }];
    await archive.rewindLiveGame(gameId, prefix, players);
    await archive.rewindLiveGame(gameId, prefix, players);
    expect(await read(asAdmin)).toMatchObject([changed, { id: 'new', order: 2, payload: chat }]);
    expect(await read(viewer(human))).toMatchObject([{ order: 1, payload: chat }, { order: 2, payload: truthEvent.payload }]);
    expect(await read(viewer(storyteller))).toMatchObject([{ order: 1, payload: chat }]);
    expect((await archive.detail(asAdmin, gameId))?.participants[0]).toMatchObject(players[0]);
    await archive.upsertEvents(gameId, [{ ...truthEvent, id: 'removed', order: 3, publicPayload: truthEvent.payload }]);
    expect((await read(viewer(human)))[2]).toMatchObject({ order: 3, payload: truthEvent.payload });
  });

  it('撤销不能改写联机、普通模拟或已结束的线下说书档案', async () => {
    const archive = repository();
    for (const source of ['room', 'simulation', 'live-storytelling'] as const) {
      const id = source as GameId;
      await archive.start({ ...mixed, gameId: id, source });
      await archive.upsertEvents(id, [truthEvent]);
      if (source === 'live-storytelling') await archive.update(id, { status: 'finished' });
      await archive.rewindLiveGame(id, [], [{ actorId: human, alive: false }]);
      expect((await archive.events(asAdmin, id, { limit: 10 }))?.items).toEqual([truthEvent]);
      expect((await archive.detail(asAdmin, id))?.participants[0]?.alive).toBeNull();
    }
  });

  it('archives simulated manual seats without granting their temporary actor ids account access', async () => {
    const archive = repository();
    const seat = { ...mixed.participants[0]!, actorType: 'simulated' as const, accountId: null };
    await expect(archive.start({ ...mixed, participants: [seat] })).rejects.toThrow();
    await archive.start({ ...mixed, source: 'simulation', participants: [seat] });
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({ participants: [{ actorId: human, actorType: 'simulated', accountId: null }] });
    expect(await archive.detail(viewer(human), gameId)).toBeUndefined();
  });

  it('preserves public chat with a NUL in admin and delivered payloads', async () => {
    const archive = repository();
    await archive.start(mixed);
    const payload = { ...chat, entry: { ...chat.entry, body: 'before\0after\udfff' } };
    await archive.upsertEvents(gameId, [{ id: 'chat:1', order: 1, payload, publicPayload: payload,
      deliveries: [{ accountId: human, payload }] }]);
    for (const as of [asAdmin, viewer(human), viewer(storyteller)]) {
      expect((await archive.events(as, gameId, { limit: 1 }))?.items[0]?.payload).toEqual(payload);
    }
  });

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

    await archive.update(gameId, { status: 'interrupted', endedAt: 1_500, revealed: true, interruptionReason: 'save-switch' });
    await archive.update(gameId, { status: 'interrupted', endedAt: 1_550, interruptionReason: 'server-restart' });
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({ interruptionReason: 'save-switch', endedAt: 1_500 });
    expect(await archive.detail(viewer(human), gameId)).not.toHaveProperty('interruptionReason');
    expect(await archive.detail(viewer(human), gameId)).toMatchObject({ status: 'interrupted', revealed: false });
    expect((await archive.events(viewer(human), gameId, query))?.items.map(row => row.id)).toEqual(['visible:1']);
    await archive.update(gameId, { status: 'finished', winner: 'good', endedAt: 1_900, revealed: true });
    expect(await archive.detail(asAdmin, gameId)).not.toHaveProperty('interruptionReason');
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
      status: 'finished', endedAt: 4_900, winner: 'good', participants: [{ actorId: 'human-1', role: 'washerwoman' }],
    });
    expect(await archive.detail(asAdmin, gameId)).toMatchObject({
      status: 'finished', endedAt: 4_900, winner: 'good', participants: [{ role: 'washerwoman' }, {}, {}],
    });
  });

  it('keeps the verified statistics outcome when a partial archive finish follows an interruption', async () => {
    const archive = repository();
    const stats = statsRepository();
    const humanGame = 'stats-archive' as GameId;
    const result: GameResult = {
      gameId: humanGame, endedAt: 4_900, winner: 'good', journal: [],
      players: [{ accountId: human, seat: 1, displayName: '玩家', role: 'washerwoman', alignment: 'good', alive: false, won: true }],
    };
    await archive.start({
      ...mixed, gameId: humanGame, roster: 'human',
      participants: mixed.participants.filter(actor => actor.actorType === 'human'),
    });
    await archive.update(humanGame, { participants: [{ actorId: 'human-1', role: 'drunk', alive: true }] });
    await archive.upsertEvents(humanGame, [truthEvent]);
    await archive.update(humanGame, { status: 'interrupted', endedAt: 5_000 });
    await stats.record(result);
    expect((await stats.history(human)).recent).toMatchObject([{ gameId: humanGame, endedAt: 4_900 }]);
    expect(await stats.detail(human, humanGame)).toMatchObject({ winner: 'good', endedAt: 4_900 });

    await archive.update(humanGame, { status: 'finished', winner: 'good' });
    expect((await stats.history(human)).recent).toMatchObject([{ gameId: humanGame, endedAt: 4_900 }]);
    expect(await stats.detail(human, humanGame)).toMatchObject({ winner: 'good', endedAt: 4_900 });
    expect(await archive.detail(asAdmin, humanGame)).toMatchObject({
      source: 'room', status: 'finished', endedAt: 4_900, winner: 'good', revealed: false,
      participants: [{ role: 'washerwoman', alive: false, won: true }, {}],
    });
    expect(await archive.events(viewer(human), humanGame, { limit: 10 })).toMatchObject({ scope: 'visible', items: [] });

    await stats.record({ ...result, endedAt: 6_000, winner: 'evil' });
    await archive.update(humanGame, { status: 'finished', endedAt: 6_000, winner: 'evil', revealed: true });
    expect(await archive.detail(viewer(human), humanGame)).toMatchObject({
      status: 'finished', endedAt: 4_900, winner: 'good', revealed: true,
    });
    expect((await stats.summary(human)).total).toEqual({ games: 1, wins: 1 });
  });

  it('confirms participant fields independently when statistics omit a player', async () => {
    const archive = repository();
    const stats = statsRepository();
    await archive.start({
      ...mixed, roster: 'human',
      participants: [
        mixed.participants[0]!,
        { actorId: 'player-b', kind: 'player', actorType: 'human', accountId: stranger, seat: 2, displayName: 'B' },
      ],
    });
    await archive.update(gameId, { participants: [
      { actorId: 'player-b', role: 'drunk', alignment: 'good', won: true, alive: true },
    ] });
    await archive.update(gameId, { status: 'interrupted', endedAt: 5_000 });
    await stats.record({
      gameId, endedAt: 4_900, winner: 'good', journal: [],
      players: [{ accountId: human, seat: 1, displayName: '玩家', role: 'washerwoman', alignment: 'good', won: true, alive: true }],
    });
    await archive.update(gameId, { status: 'finished', revealed: true, participants: [
      { actorId: 'human-1', role: 'imp', alignment: 'evil', won: false, alive: false },
      { actorId: 'player-b', role: 'imp', won: false },
    ] });
    expect(await archive.detail(viewer(human), gameId)).toMatchObject({
      endedAt: 4_900, revealed: true, participants: [
        { role: 'washerwoman', alignment: 'good', won: true, alive: true },
        { role: 'imp', alignment: null, won: false, alive: null },
      ],
    });

    await archive.update(gameId, { participants: [{ actorId: 'player-b', alignment: 'evil', alive: false }] });
    expect((await archive.detail(asAdmin, gameId))?.participants[1]).toMatchObject({
      role: 'imp', alignment: 'good', won: false, alive: true,
    });
    expect((await archive.detail(viewer(human), gameId))?.participants[1]).toMatchObject({
      role: 'imp', alignment: null, won: false, alive: null,
    });

    await archive.update(gameId, { status: 'finished', participants: [
      { actorId: 'player-b', role: 'poisoner', alignment: 'evil', won: true, alive: false },
    ] });
    const resolved = {
      actorId: 'player-b', kind: 'player', actorType: 'human', accountId: stranger, seat: 2, displayName: 'B',
      role: 'imp', alignment: 'evil', won: false, alive: false,
    };
    expect((await archive.detail(viewer(human), gameId))?.participants[1]).toEqual(resolved);
    expect((await archive.detail(asAdmin, gameId))?.participants[1]).toEqual(resolved);
  });
}

const prompt: LlmRequestStart = {
  attemptId: 'attempt-a', requestId: 'request-1', kind: 'initial', gameId, roomId, actorId: 'ai-1', actorKind: 'player', seat: 2,
  day: 1, task: 'night', model: 'model-a', startedAt: 1_000, requestBody: '{ "secretContext": "only in detail" }\n',
};

function llmContract(repository: () => LlmRequestRepository, archive: () => GameArchiveRepository) {
  it('summarizes every attempt for one game and preserves unknown cache coverage after expiry', async () => {
    const requests = repository();
    await archive().start(mixed);
    await archive().start({ ...mixed, gameId: 'other-game' as GameId });
    for (let i = 0; i < 105; i++) {
      const attemptId = 'summary-' + i;
      await requests.start({ ...prompt, attemptId });
      await requests.complete(attemptId, { status: 'succeeded', completedAt: 2000,
        usage: { inputTokens: 100, outputTokens: 10, ...(i < 100 ? { cachedInputTokens: 60 } : {}) } });
    }
    await requests.start({ ...prompt, attemptId: 'failed' });
    await requests.complete('failed', { status: 'failed', completedAt: 2000 });
    await requests.start({ ...prompt, attemptId: 'pending' });
    await requests.start({ ...prompt, attemptId: 'other', gameId: 'other-game' as GameId });
    await requests.expireBodies(10000, 100);
    expect(await requests.summarize(gameId)).toEqual({
      requestCount: 107, succeededCount: 105, failedCount: 1, cancelledCount: 0, pendingCount: 1,
      usageReportedCount: 105, inputTokens: 10500, outputTokens: 1050,
      cacheReportedCount: 100, cacheEligibleInputTokens: 10000, cachedInputTokens: 6000, models: ['model-a'],
    });
    expect(await requests.summarize('missing' as GameId)).toMatchObject({ requestCount: 0, models: [] });
  });

  it('settles abandoned physical sends without fabricating a response or execution', async () => {
    const requests = repository();
    await archive().start(mixed);
    await requests.start(prompt);
    expect(await requests.interruptPending(4_000)).toBe(1);
    expect(await requests.interruptPending(4_001)).toBe(0);
    expect(await requests.detail(prompt.attemptId)).toMatchObject({ status: 'cancelled', parseStatus: 'skipped',
      executionStatus: 'unknown', responseBody: null, error: { code: 'process-interrupted' }, completedAt: 4000 });
  });
  it.each([false, true])('recovers a missing parse receipt after transport settled (expired=%s)', async expired => {
    const requests = repository();
    await archive().start(mixed);
    for (const status of ['succeeded', 'failed', 'cancelled'] as const) {
      await requests.start({ ...prompt, attemptId: status });
      await requests.complete(status, { status, completedAt: 1012, durationMs: 12, usage: { inputTokens: 3, outputTokens: 1 },
        responseBody: 'raw\0\n', responseText: 'answer', error: status === 'succeeded' ? null : { code: status } });
      if (status === 'cancelled') await requests.setOutcome(status, { executionStatus: 'expired', executionResult: { reason: 'deadline' } });
    }
    if (expired) expect(await requests.expireBodies(2000, 100)).toBe(3);
    const before = await Promise.all(['succeeded', 'failed', 'cancelled'].map(id => requests.detail(id)));
    expect(await requests.interruptPending(4000)).toBe(3);
    expect(await requests.interruptPending(4001)).toBe(0);
    for (const row of before) {
      expect(await requests.detail(row!.attemptId)).toEqual({ ...row, parseStatus: 'interrupted' });
    }
  });
  it.each([['cancelled', 'aborted'], ['failed', 'http']] as const)(
    'attaches late physical receipts to %s/%s, respecting retention and preserving terminal results', async (status, code) => {
      const requests = repository();
      await archive().start(mixed);
      await requests.start(prompt);
      await requests.complete(prompt.attemptId, { status, completedAt: 1010, error: { code } });
      await requests.setOutcome(prompt.attemptId, { executionStatus: 'expired' });
      const late = { responseBody: 'late response', responseText: 'late answer', usage: { inputTokens: 7, outputTokens: 1 } };
      await requests.attachLateReceipt(prompt.attemptId, late);
      expect(await requests.detail(prompt.attemptId)).toMatchObject({ ...late, status, completedAt: 1010, executionStatus: 'expired', error: { code } });
      await requests.expireBodies(9_000, 100);
      await requests.attachLateReceipt(prompt.attemptId, late);
      expect(await requests.detail(prompt.attemptId)).toMatchObject({ responseBody: null, responseText: null, usage: late.usage });
    });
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
  let stats: GameStatsRepository;
  beforeEach(() => {
    archive = persistence.createInMemoryGameArchiveRepository();
    requests = persistence.createInMemoryLlmRequestRepository(archive);
    stats = persistence.createInMemoryGameStatsRepository(archive);
  });
  archiveContract(() => archive, () => stats);
  llmContract(() => requests, () => archive);
});

describe('PostgreSQL game archives and requests', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  let archive: GameArchiveRepository;
  let requests: LlmRequestRepository;
  let stats: GameStatsRepository;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => {
    await database.client.exec('TRUNCATE game_records, account_stats, account_role_stats CASCADE');
    archive = persistence.createPostgresGameArchiveRepository(database.db);
    requests = persistence.createPostgresLlmRequestRepository(database.db);
    stats = persistence.createPostgresGameStatsRepository(database.db);
  });
  afterAll(async () => { await database?.client.close(); });
  archiveContract(() => archive, () => stats);
  llmContract(() => requests, () => archive);
});
