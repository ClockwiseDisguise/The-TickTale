import { createHumanRoom, setTestPreset, startTestGame } from './test-kit.js';
import type { AccountId, RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { describe, expect, it, vi } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import * as gameSessions from '../src/game-session.js';
import type { RoomChatEvent, RoomRepository } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

const HOST = 'host' as AccountId;
const SPECTATOR = 'spec' as AccountId;
const ROLES = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const;
const CHAT_PAGE = 100;

const player = (seat: number) => `p${seat}` as AccountId;

async function setup(options: { finishedRoomTtlMs?: number; playerAvatar?: string; failPush?: boolean; asyncPushFailure?: boolean;
  seatCount?: 5 | 6 | 7; privacyRole?: 'poppygrower' | 'magician' | 'custom-concealer'; privacyInPlay?: boolean } = {}) {
  const clock = { value: 1000 };
  const events: RoomChatEvent[] = [];
  const onChange = vi.fn();
  const repository = createInMemoryRoomRepository();
  const registry = createTestRegistry();
  registry.register({ id: 'soldier', team: 'townsfolk', hooks: {} });
  if (options.privacyRole) {
    const plugin = createOfficialRegistry().get(options.privacyRole) ?? {
      id: options.privacyRole, team: 'townsfolk' as const, hooks: {},
      recognition: { concealsTeam: true as const, project: (_ctx: unknown, plan: import('@ticktale/core').RecognitionPlan) => plan },
    };
    registry.register({ ...plugin, hooks: {} });
  }
  const seatCount = options.seatCount ?? 5;
  const roles: string[] = [...ROLES, ...(seatCount === 6 ? ['saint'] : seatCount === 7 ? ['monk', 'soldier'] : [])];
  if (options.privacyInPlay) roles[2] = options.privacyRole!;
  const manager = createRoomManager({
    repository, registry, random: createTestRandom(),
    roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => clock.value,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    onChange, onChat: event => {
      events.push(event);
      if (options.failPush) throw new Error('push failed');
      if (options.asyncPushFailure) return Promise.reject(new Error('async push failed'));
    },
    ...(options.finishedRoomTtlMs === undefined ? {} : { finishedRoomTtlMs: options.finishedRoomTtlMs }),
  });
  let room = await createHumanRoom(manager, { accountId: HOST, displayName: '主持' }, {
    title: '聊天', roomKey: 'Night-26', seatCount,
  });
  await manager.join(room.id, { accountId: SPECTATOR, displayName: '观众' }, 'Night-26');
  for (let seat = 1; seat <= seatCount; seat += 1) {
    const accountId = player(seat);
    await manager.join(room.id, { accountId, displayName: accountId, ...(seat === 1 && options.playerAvatar ? { avatar: options.playerAvatar } : {}) }, 'Night-26');
    room = await manager.sit(room.id, accountId, seat);
  }
  const bluffs = seatCount === 7 ? ['gossip', 'artist', 'fisherman'] : [];
  const scriptRoles = new Set([...roles, ...bluffs, ...(options.privacyRole ? [options.privacyRole] : [])]);
  await manager.setScript(room.id, HOST, { id: 'custom', name: 'Custom', roles: [...scriptRoles], minPlayers: seatCount, maxPlayers: seatCount });
  for (const [index, role] of roles.entries()) await setTestPreset(manager, room.id, index + 1, role);
  return { manager, repository, roomId: room.id, events, onChange, clock };
}

async function start(fixture: Awaited<ReturnType<typeof setup>>) {
  await startTestGame(fixture.manager, fixture.roomId, HOST).completed;
  fixture.onChange.mockClear();
  fixture.events.length = 0;
}

describe('room manager chat', () => {
  it('ends public voice on dealing and night, and never reuses the previous daytime grant', async () => {
    const f = await setup();
    const { manager, roomId } = f;
    const window = async () => (await manager.publicVoiceRoom(roomId))?.window;
    try {
      const lobby = await window();
      expect(lobby).toBeTruthy();
      await start(f);
      expect(await window()).toBeUndefined();
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      expect(await window()).toBeUndefined();
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      const day = await window();
      expect(day).toBeTruthy();
      expect(day).not.toBe(lobby);
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      expect(await window()).toBeUndefined();
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      expect(await window()).toBeTruthy();
      expect(await window()).not.toBe(day);
    } finally { manager.dispose(); }
  });

  it('stores authoritative game days in live delivery and paged history across day transitions', async () => {
    const f = await setup();
    const { manager, roomId } = f;
    try {
      await manager.chatSend(roomId, HOST, { kind: 'public' }, '开局前');
      expect(f.events.at(-1)?.entry.game).toBeUndefined();
      await start(f);
      const gameId = (await manager.getGameSnapshot(roomId, HOST)).gameId;
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      await manager.chatSend(roomId, player(1), { kind: 'public' }, '第一天');
      expect(f.events.at(-1)?.entry.game).toEqual({ id: gameId, day: 1, phase: 'day' });
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.chatSend(roomId, HOST, { kind: 'public' }, '夜间提醒');
      expect(f.events.at(-1)?.entry.game?.phase).toBe('night');
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      await manager.chatSend(roomId, player(2), { kind: 'public' }, '第二天');
      expect(f.events.at(-1)?.entry.game).toEqual({ id: gameId, day: 2, phase: 'day' });
      const page = await manager.getChatHistory(roomId, HOST, { kind: 'public' }, 1, CHAT_PAGE);
      expect(page.entries.map(entry => entry.game)).toEqual(f.events.map(event => event.entry.game));
    } finally { manager.dispose(); }
  });

  it('creates the evil group on the first day and keeps its messages private to its fixed members and storyteller', async () => {
    const f = await setup({ seatCount: 7 });
    const { manager, roomId } = f;
    const channel = { kind: 'evil' } as const;
    try {
      await start(f);
      expect((await manager.getGameSnapshot(roomId, player(4))).evilChat).toBeUndefined();
      await expect(manager.chatSend(roomId, player(4), channel, '首夜不能发群聊'))
        .rejects.toMatchObject({ code: 'forbidden' });
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      const members = [player(4), player(5)];
      for (const actor of [...members, HOST]) {
        expect((await manager.getGameSnapshot(roomId, actor)).evilChat?.members.map(member => member.accountId)).toEqual(members);
      }
      for (const actor of [player(1), SPECTATOR]) {
        expect((await manager.getGameSnapshot(roomId, actor)).evilChat).toBeUndefined();
        await expect(manager.getChatHistory(roomId, actor, channel, 0, CHAT_PAGE)).rejects.toMatchObject({ code: 'forbidden' });
        await expect(manager.chatSend(roomId, actor, channel, '越权消息')).rejects.toMatchObject({ code: 'forbidden' });
      }
      await manager.chatSend(roomId, player(4), channel, '邪恶方计划');
      expect(f.events.at(-1)).toMatchObject({ channel: 'evil', recipients: [HOST, ...members], entry: { group: 'evil', seq: 1 } });
      const gameId = (await manager.getGameSnapshot(roomId, player(1))).gameId;
      for (const actor of [...members, HOST]) {
        const history = await manager.getChatHistory(roomId, actor, channel, 0, CHAT_PAGE);
        expect(history.entries.map(entry => entry.body)).toEqual(['邪恶方计划']);
        expect((await manager.getChatHistory(roomId, actor, { kind: 'public' }, 0, CHAT_PAGE)).entries).toEqual([]);
      }
      const evilHistory = await manager.getSeatHistory(roomId, player(5), gameId, 5);
      expect(evilHistory.events.filter(event => event.kind === 'chat')).toMatchObject([{ channel: 'evil', entry: { body: '邪恶方计划' } }]);
      expect((await manager.getSeatHistory(roomId, player(1), gameId, 1)).events.some(event => event.kind === 'chat')).toBe(false);
      await manager.chatSend(roomId, HOST, channel, '说书人提醒');
      expect((await manager.getChatHistory(roomId, player(4), channel, 0, CHAT_PAGE)).head).toBe(2);
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      expect((await manager.getGameSnapshot(roomId, player(4))).evilChat?.members.map(member => member.accountId)).toEqual(members);
      expect((await manager.getChatHistory(roomId, player(4), channel, 0, CHAT_PAGE)).head).toBe(2);
      await manager.dispatch(roomId, HOST, { type: 'storytellerKill', target: 4 }).completed;
      await manager.chatSend(roomId, player(4), channel, '死亡后仍可群聊');
      expect((await manager.getChatHistory(roomId, player(5), channel, 0, CHAT_PAGE)).entries.at(-1)?.body).toBe('死亡后仍可群聊');
      await manager.dispatch(roomId, HOST, { type: 'forceEnd', winner: 'good', reason: '结算' }).completed;
      await expect(manager.getChatHistory(roomId, player(1), channel, 0, CHAT_PAGE)).rejects.toMatchObject({ code: 'forbidden' });
    } finally { manager.dispose(); }
  });

  it.each([5, 6] as const)('does not disclose an evil group in a %i-player game without default mutual recognition', async seatCount => {
    const f = await setup({ seatCount });
    try {
      await start(f);
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterNight' }).completed;
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterDay' }).completed;
      for (const actor of [HOST, player(4), player(5)]) {
        expect((await f.manager.getGameSnapshot(f.roomId, actor)).evilChat).toBeUndefined();
        await expect(f.manager.chatSend(f.roomId, actor, { kind: 'evil' }, '不能绕过互认'))
          .rejects.toMatchObject({ code: 'forbidden' });
        await expect(f.manager.getChatHistory(f.roomId, actor, { kind: 'evil' }, 0, CHAT_PAGE))
          .rejects.toMatchObject({ code: 'forbidden' });
      }
      expect(f.events).toEqual([]);
    } finally { f.manager.dispose(); }
  });

  it.each([
    { privacyRole: 'poppygrower', privacyInPlay: false }, { privacyRole: 'poppygrower', privacyInPlay: true },
    { privacyRole: 'magician', privacyInPlay: false }, { privacyRole: 'magician', privacyInPlay: true },
    { privacyRole: 'custom-concealer', privacyInPlay: false },
  ] as const)('keeps the fixed evil group unavailable for a public $privacyRole script (in play: $privacyInPlay)', async options => {
    const f = await setup({ seatCount: 7, ...options });
    try {
      await start(f);
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterNight' }).completed;
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterDay' }).completed;
      for (const actor of [HOST, player(3), player(4), player(5)]) {
        expect((await f.manager.getGameSnapshot(f.roomId, actor)).evilChat).toBeUndefined();
        await expect(f.manager.chatSend(f.roomId, actor, { kind: 'evil' }, '不能暴露真实名单'))
          .rejects.toMatchObject({ code: 'forbidden' });
        await expect(f.manager.getChatHistory(f.roomId, actor, { kind: 'evil' }, 0, CHAT_PAGE))
          .rejects.toMatchObject({ code: 'forbidden' });
      }
      const gameId = (await f.manager.getGameSnapshot(f.roomId, HOST)).gameId;
      expect((await f.manager.getSeatHistory(f.roomId, player(4), gameId, 4)).events.filter(event => event.kind === 'chat')).toEqual([]);
      expect(f.events).toEqual([]);
      await f.manager.dispatch(f.roomId, HOST, { type: 'storytellerKill', target: 3 }).completed;
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterNight' }).completed;
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterDay' }).completed;
      expect((await f.manager.getGameSnapshot(f.roomId, player(4))).evilChat).toBeUndefined();
    } finally { f.manager.dispose(); }
  });

  it('returns zero history rows on idle five-seat polls after 20,000 public messages', async () => {
    const f = await setup();
    const makeSession = gameSessions.createGameSession;
    const builds = vi.fn();
    const factory = vi.spyOn(gameSessions, 'createGameSession').mockImplementation(deps => {
      const session = makeSession(deps);
      const history = session.seatHistory.bind(session);
      vi.spyOn(session, 'seatHistory').mockImplementation((seat, account) => {
        const rows = history(seat, account);
        builds(rows.length);
        return rows;
      });
      return session;
    });
    try {
      await start(f);
      const game = (await f.manager.getGameSnapshot(f.roomId, player(1))).gameId;
      for (let i = 0; i < 20_000; i++) {
        if (i % 30 === 0) f.clock.value += 60_001;
        await f.manager.chatSend(f.roomId, HOST, { kind: 'public' }, '原话' + i);
      }
      const heads = [];
      for (let seat = 1; seat <= 5; seat++) {
        const initial = await f.manager.getSeatHistory(f.roomId, player(seat), game, seat);
        expect(initial.events.filter(row => row.kind === 'chat')).toHaveLength(20_000);
        heads.push(initial.head);
      }
      expect(builds.mock.calls.map(([count]) => count)).toEqual(heads);
      builds.mockClear();
      for (let pass = 0; pass < 4; pass++) {
        for (let seat = 1; seat <= 5; seat++) {
          const quiet = await f.manager.getSeatHistory(f.roomId, player(seat), game, seat, heads[seat - 1]);
          expect(quiet.events).toHaveLength(0);
        }
      }
      expect(builds).not.toHaveBeenCalled();
      const next = await f.manager.getSeatHistory(f.roomId, player(1), game, 1);
      expect(next.events.filter(row => row.kind === 'chat').map(row => row.entry.body))
        .toEqual(Array.from({ length: 20_000 }, (_, i) => '原话' + i));
      expect(builds.mock.calls).toEqual([[heads[0]]]);
    } finally { factory.mockRestore(); f.manager.dispose(); }
  }, 30_000);

  it('recovers seat-authorized chat and journal in publication order with send-time identity', async () => {
    const f = await setup();
    const { manager, roomId } = f;
    try {
      await start(f);
      const game = (await manager.getGameSnapshot(roomId, player(1))).gameId;
      const read = () => manager.getSeatHistory(roomId, player(1), game, 1);
      await manager.chatSend(roomId, SPECTATOR, { kind: 'direct', peerAccountId: player(1) }, '同一句：“我是圣徒。”');
      await manager.chatSend(roomId, HOST, { kind: 'public' }, '同一句：“我是圣徒。”');
      await manager.chatSend(roomId, player(3), { kind: 'direct', peerAccountId: player(2) }, '无关私聊');
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      await manager.chatSend(roomId, player(1), { kind: 'direct', peerAccountId: SPECTATOR }, '原来的收件人。');
      const history = await read();
      expect(history.head).toBe(history.events.length);
      await expect(manager.getSeatHistory(roomId, player(1), game, 1, history.head)).resolves.toMatchObject({ events: [] });
      const chats = history.events.filter(event => event.kind === 'chat');
      expect(chats.map(event => [event.entry.seq, event.entry.at, event.entry.body, event.from, event.to])).toEqual([
        [1, 1000, '同一句：“我是圣徒。”', { kind: 'spectator', id: SPECTATOR, name: '观众' }, 1],
        [1, 1000, '同一句：“我是圣徒。”', { kind: 'storyteller', id: HOST, name: '主持' }, undefined],
        [2, 1000, '原来的收件人。', 1, { kind: 'spectator', id: SPECTATOR, name: '观众' }],
      ]);
      expect(chats.map(event => event.publishOrder)).toEqual([0, 1, 3].map(index => f.events[index]?.seatRecipients.find(recipient => recipient.seat === 1)?.publishOrder));
      const dawn = history.events.find(event => event.kind === 'journal' && event.entry.event.type === 'phase.changed' && event.entry.event.stage === 'dawn');
      expect(dawn?.publishOrder).toBeGreaterThan(chats[1]!.publishOrder);
      expect(dawn?.publishOrder).toBeLessThan(chats[2]!.publishOrder);
      const authorizedJournal = history.events.flatMap(event => event.kind === 'journal' ? [event.entry] : []);
      const ordinaryPage = await manager.getGameJournal(roomId, player(1), 0, history.snapshot.journalEpoch, 100);
      expect(authorizedJournal).toEqual(ordinaryPage.entries);
      expect(JSON.stringify(history.events)).not.toContain('无关私聊');
      await expect(manager.getSeatHistory(roomId, player(1), game, 2)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(manager.getSeatHistory(roomId, HOST, game, 1)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(manager.getSeatHistory(roomId, player(1), 'wrong-game' as typeof game, 1)).rejects.toMatchObject({ code: 'game-not-started' });
      const publicPage = await manager.getChatHistory(roomId, player(1), { kind: 'public' }, 0, CHAT_PAGE);
      expect(publicPage.entries).toEqual([f.events[1]?.entry]);
      expect(publicPage.entries[0]).not.toHaveProperty('publishOrder');
      await manager.dispatch(roomId, HOST, { type: 'forceEnd', winner: 'good', reason: '结束' }).completed;
      const afterReveal = await read();
      expect(afterReveal.events.slice(0, history.events.length)).toEqual(history.events);
      expect(afterReveal.events.some(event => event.kind === 'journal' && event.entry.audience.kind === 'truth')).toBe(false);
    } finally { manager.dispose(); }
  });

  it('anchors delivery to the publicly delivered journal without exposing the anchor in chat history', async () => {
    const f = await setup();
    try {
      await start(f);
      const publicHead = async () => (await f.manager.getGameSnapshot(f.roomId, SPECTATOR)).journalHead;
      const before = await publicHead();
      await f.manager.chatSend(f.roomId, player(1), { kind: 'public' }, '第一条消息');
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterNight' }).completed;
      await f.manager.dispatch(f.roomId, HOST, { type: 'enterDay' }).completed;
      const after = await publicHead();
      expect(after).toBeGreaterThan(before);
      await f.manager.chatSend(f.roomId, player(2), { kind: 'direct', peerAccountId: player(1) }, '第二条消息');
      expect(f.events.map(event => event.position)).toEqual([
        { publicJournalHead: before, day: 0, phase: 'night' },
        { publicJournalHead: after, day: 1, phase: 'day' },
      ]);
      expect(f.events[1]?.recipients).toEqual([player(2), player(1)]);
      const history = await f.manager.getChatHistory(f.roomId, player(1), { kind: 'public' }, 0, CHAT_PAGE);
      expect(history.entries[0]).not.toHaveProperty('publicJournalHead');
    } finally { f.manager.dispose(); }
  });
  it('commits one operation per sender exactly once and keeps independent identical messages', async () => {
    const f = await setup({ failPush: true }); await start(f);
    const actor = player(1);
    const gameId = (await f.manager.getGameSnapshot(f.roomId, actor)).gameId;
    const operation = { gameId, seat: 1, operationId: 'line' };
    const channel = { kind: 'public' } as const;
    const send = (body: string) => f.manager.chatSend(f.roomId, actor, channel, body, operation);
    try {
      const [receipt, replay] = await Promise.all([send('first'), send('changed draft')]);
      expect(receipt).toEqual({ gameId, playerId: actor, operationId: 'line', accepted: true,
        channel: 'public', entryId: f.events[0]!.publication!.id, seq: 1 });
      expect(replay).toEqual(receipt);
      expect(f.events[0]?.receipt).toEqual(receipt);
      expect(await f.manager.readChatReceipt(f.roomId, actor, channel, operation)).toEqual(receipt);
      await expect(f.manager.chatSend(f.roomId, actor, { kind: 'direct', peerAccountId: player(2) }, 'first', operation))
        .rejects.toMatchObject({ code: 'invalid-request' });
      await expect(f.manager.chatSend(f.roomId, actor, channel, 'first', { ...operation, seat: 2 }))
        .rejects.toMatchObject({ code: 'forbidden' });
      await expect(f.manager.chatSend(f.roomId, actor, channel, 'first', { ...operation, gameId: 'expired' }))
        .rejects.toMatchObject({ code: 'game-not-started' });
      await f.manager.chatSend(f.roomId, actor, channel, 'first', { ...operation, operationId: 'new' });
      expect(f.events.map(event => event.entry.body)).toEqual(['first', 'first']);
    } finally { f.manager.dispose(); }
  });
  it('retains the receipt after an asynchronous push failure', async () => {
    const f = await setup({ asyncPushFailure: true });
    try {
      await start(f);
      const actor = player(1);
      const operation = { gameId: (await f.manager.getGameSnapshot(f.roomId, actor)).gameId, seat: 1, operationId: 'async' };
      const receipt = await f.manager.chatSend(f.roomId, actor, { kind: 'public' }, 'original', operation);
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(await f.manager.readChatReceipt(f.roomId, actor, { kind: 'public' }, operation)).toEqual(receipt);
      expect(f.events).toHaveLength(1);
    } finally { f.manager.dispose(); }
  });

  it('recovers an accepted private operation when the original recipient is no longer a member', async () => {
    const f = await setup();
    try {
      await start(f);
      const actor = player(1), route = { kind: 'direct', peerAccountId: SPECTATOR } as const;
      const gameId = (await f.manager.getGameSnapshot(f.roomId, actor)).gameId;
      const operation = { gameId, seat: 1, operationId: 'private' };
      const receipt = await f.manager.chatSend(f.roomId, actor, route, 'original', operation);
      const room = (await f.repository.find(f.roomId))!;
      expect(await f.repository.save({ ...room, version: room.version + 1,
        members: room.members.filter(member => member.accountId !== SPECTATOR) }, room.version)).toBe(true);
      expect(await f.manager.readChatReceipt(f.roomId, actor, route, operation)).toEqual(receipt);
      expect(await f.manager.chatSend(f.roomId, actor, route, 'retry', operation)).toEqual(receipt);
      await expect(f.manager.chatSend(f.roomId, actor, route, 'new message', { ...operation, operationId: 'new' }))
        .rejects.toMatchObject({ code: 'forbidden' });
      expect(receipt?.peerAccountId).toBe(SPECTATOR);
      expect(f.events.map(event => event.entry.body)).toEqual(['original']);
    } finally { f.manager.dispose(); }
  });

  it('keeps avatar resources out of chat history and push events', async () => {
    const avatar = '/api/avatars/p1/0123456789abcdef.png';
    const fixture = await setup({ playerAvatar: avatar });
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await manager.chatSend(roomId, player(1), { kind: 'public' }, 'hello');
      expect(fixture.events[0]?.entry.sender).toEqual({ accountId: player(1), displayName: player(1) });
      const page = await manager.getChatHistory(roomId, HOST, { kind: 'public' }, 0, CHAT_PAGE);
      expect(page.entries[0]?.sender).toEqual({ accountId: player(1), displayName: player(1) });
      await manager.chatSend(roomId, player(2), { kind: 'direct', peerAccountId: player(1) }, 'hello again');
      expect(fixture.events[1]?.entry.sender).toEqual({ accountId: player(2), displayName: player(2) });
      expect(fixture.events[1]?.entry.recipient).toEqual({ accountId: player(1), displayName: player(1) });
    } finally { manager.dispose(); }
  });

  it('allows chat while the room is still in the lobby', async () => {
    const manager = createRoomManager({
      repository: createInMemoryRoomRepository(), registry: createTestRegistry(), random: createTestRandom(),
      roomId: () => '100002' as RoomId, gameId: createTestGameIds(), now: () => 1000,
      keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    });
    try {
      const room = await createHumanRoom(manager, { accountId: HOST, displayName: '主持' }, {
        title: '大厅', roomKey: 'Night-26', seatCount: 5,
      });
      await manager.join(room.id, { accountId: player(1), displayName: 'p1' }, 'Night-26');
      await manager.chatSend(room.id, player(1), { kind: 'public' }, 'hello');
      await manager.chatSend(room.id, player(1), { kind: 'direct', peerAccountId: HOST }, 'psst');
      const page = await manager.getChatHistory(room.id, player(1), { kind: 'public' }, 0, CHAT_PAGE);
      expect(page.entries.map(entry => entry.body)).toEqual(['hello']);
      const direct = await manager.getChatHistory(room.id, HOST, { kind: 'direct', peerAccountId: player(1) }, 0, CHAT_PAGE);
      expect(direct.entries.map(entry => entry.body)).toEqual(['psst']);
    } finally {
      manager.dispose();
    }
  });

  it('keeps lobby chat continuous across game start', async () => {
    const fixture = await setup();
    try {
      await fixture.manager.chatSend(fixture.roomId, player(1), { kind: 'public' }, 'before start');
      expect(fixture.events.at(-1)?.gameId).toBeUndefined();
      await start(fixture);
      const snapshot = await fixture.manager.getGameSnapshot(fixture.roomId, player(2));
      const receipt = await fixture.manager.chatSend(fixture.roomId, player(2), { kind: 'public' }, 'after start',
        { gameId: snapshot.gameId, seat: 2, operationId: 'after-start' });
      expect(receipt).toMatchObject({ accepted: true, seq: 2 });
      expect(fixture.events.at(-1)?.gameId).toBe(snapshot.gameId);
      const page = await fixture.manager.getChatHistory(fixture.roomId, SPECTATOR, { kind: 'public' }, 0, CHAT_PAGE);
      expect(page.entries.map(entry => entry.body)).toEqual(['before start', 'after start']);
      const history = await fixture.manager.getSeatHistory(fixture.roomId, player(2), snapshot.gameId, 2);
      const chats = history.events.filter(event => event.kind === 'chat');
      expect(chats.map(event => event.entry.body)).toEqual(['after start']);
      expect(chats[0]).toMatchObject({ id: receipt?.entryId, from: 2 });
      expect(history.head).toBe(history.events.length);
    } finally {
      fixture.manager.dispose();
    }
  });

  it('authenticates membership and resolves the direct peer inside the room', async () => {
    const fixture = await setup();
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await expect(manager.chatSend(roomId, 'stranger' as AccountId, { kind: 'public' }, 'hello'))
        .rejects.toMatchObject({ code: 'not-member' });
      await expect(manager.getChatHistory(roomId, 'stranger' as AccountId, { kind: 'public' }, 0, CHAT_PAGE))
        .rejects.toMatchObject({ code: 'not-member' });
      await expect(manager.chatSend(roomId, player(1), { kind: 'direct', peerAccountId: 'ghost' as AccountId }, 'hi'))
        .rejects.toMatchObject({ code: 'forbidden' });
      await expect(manager.chatSend(roomId, player(1), { kind: 'direct', peerAccountId: player(1) }, 'hi'))
        .rejects.toMatchObject({ code: 'invalid-request' });
      expect(fixture.events).toEqual([]);
    } finally {
      manager.dispose();
    }
  });

  it('broadcasts public chat to every member including the storyteller and spectator', async () => {
    const fixture = await setup();
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await manager.chatSend(roomId, player(1), { kind: 'public' }, 'good morning');

      expect(fixture.events).toHaveLength(1);
      const event = fixture.events[0]!;
      expect(event).toMatchObject({
        roomId, gameId: 'game-1', channel: 'public',
        entry: { seq: 1, body: 'good morning', sender: { accountId: 'p1', displayName: 'p1' } },
      });
      expect(event.entry.recipient).toBeUndefined();
      expect(event.recipients).toHaveLength(7);
      expect(new Set(event.recipients)).toEqual(new Set([HOST, SPECTATOR, player(1), player(2), player(3), player(4), player(5)]));

      const page = await manager.getChatHistory(roomId, HOST, { kind: 'public' }, 0, CHAT_PAGE);
      expect(page.head).toBe(1);
      expect(page.entries[0]!.body).toBe('good morning');
      await expect(manager.getChatHistory(roomId, HOST, { kind: 'public' }, -1, CHAT_PAGE))
        .rejects.toMatchObject({ code: 'invalid-request' });
    } finally {
      manager.dispose();
    }
  });

  it('delivers direct chat only to its two participants', async () => {
    const fixture = await setup();
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await manager.chatSend(roomId, player(1), { kind: 'direct', peerAccountId: player(2) }, 'psst');

      expect(fixture.events).toHaveLength(1);
      const event = fixture.events[0]!;
      expect(event.channel).toBe('direct');
      expect(event.recipients).toEqual([player(1), player(2)]);
      expect(event.recipients).not.toContain(HOST);
      expect(event.entry.recipient).toEqual({ accountId: 'p2', displayName: 'p2' });

      const asPeer = await manager.getChatHistory(roomId, player(2), { kind: 'direct', peerAccountId: player(1) }, 0, CHAT_PAGE);
      expect(asPeer.head).toBe(1);
      expect(asPeer.entries[0]!.body).toBe('psst');
      const asStoryteller = await manager.getChatHistory(roomId, HOST, { kind: 'direct', peerAccountId: player(2) }, 0, CHAT_PAGE);
      expect(asStoryteller.head).toBe(0);
      expect(asStoryteller.entries).toEqual([]);
      expect(JSON.stringify(asStoryteller)).not.toContain('psst');
      expect((await manager.getChatHistory(roomId, HOST, { kind: 'public' }, 0, CHAT_PAGE)).entries).toEqual([]);
    } finally {
      manager.dispose();
    }
  });

  it('lets spectators and dead players speak', async () => {
    const fixture = await setup();
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'storytellerKill', target: 1 }).completed;

      await manager.chatSend(roomId, SPECTATOR, { kind: 'public' }, 'from the gallery');
      await manager.chatSend(roomId, player(1), { kind: 'public' }, 'dead men chat');
      expect(fixture.events.map(event => event.entry.sender.accountId)).toEqual([SPECTATOR, player(1)]);
    } finally {
      manager.dispose();
    }
  });

  it('keeps chat available after settlement without notifying snapshots', async () => {
    const fixture = await setup();
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await manager.chatSend(roomId, player(1), { kind: 'public' }, 'one');
      await manager.dispatch(roomId, HOST, { type: 'forceEnd', winner: 'good', reason: '结算' }).completed;
      fixture.onChange.mockClear();

      await manager.chatSend(roomId, player(2), { kind: 'public' }, 'two');
      await manager.chatSend(roomId, player(2), { kind: 'direct', peerAccountId: player(3) }, 'three');
      await manager.chatSend(roomId, HOST, { kind: 'public' }, 'four');
      expect(fixture.onChange).not.toHaveBeenCalled();

      const page = await manager.getChatHistory(roomId, SPECTATOR, { kind: 'public' }, 0, CHAT_PAGE);
      expect(page.entries.map(entry => entry.body)).toEqual(['one', 'two', 'four']);
    } finally {
      manager.dispose();
    }
  });

  it('checks a cancelled AI operation after admission and immediately before append', async () => {
    const fixture = await setup();
    try {
      await start(fixture);
      const gameId = (await fixture.manager.getGameSnapshot(fixture.roomId, player(1))).gameId;
      let active = true;
      const write = fixture.manager.chatSend(fixture.roomId, player(1), {kind:'public'}, '过期尾句', { gameId, seat: 1, operationId: 'tail' }, () => active);
      active = false;
      await expect(write).rejects.toMatchObject({code:'game-busy'});
      expect(fixture.events).toHaveLength(0);
      const history = await fixture.manager.getChatHistory(fixture.roomId, player(1), {kind:'public'}, 0, CHAT_PAGE);
      expect(history.entries).toHaveLength(0);
    } finally { fixture.manager.dispose(); }
  });

  it('drops chat with the reclaimed room', async () => {
    const fixture = await setup({ finishedRoomTtlMs: 1000 });
    const { manager, roomId, clock } = fixture;
    try {
      await start(fixture);
      await manager.dispatch(roomId, HOST, { type: 'forceEnd', winner: 'good', reason: '结算' }).completed;
      clock.value += 1000;
      await manager.reclaimFinishedRooms();

      await expect(manager.chatSend(roomId, player(1), { kind: 'public' }, 'late'))
        .rejects.toMatchObject({ code: 'room-not-found' });
      await expect(manager.getChatHistory(roomId, player(1), { kind: 'public' }, 0, CHAT_PAGE))
        .rejects.toMatchObject({ code: 'room-not-found' });
    } finally {
      manager.dispose();
    }
  });

  it('rechecks the room before installing a lazily created chat log', async () => {
    const base = createInMemoryRoomRepository();
    let armed = false;
    let finds = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const repository: RoomRepository = {
      ...base,
      async find(id) {
        if (armed) {
          finds += 1;
          if (finds === 2) await gate;
        }
        return base.find(id);
      },
    };
    const events: RoomChatEvent[] = [];
    const manager = createRoomManager({
      repository, registry: createTestRegistry(), random: createTestRandom(),
      roomId: () => '100003' as RoomId, gameId: createTestGameIds(), now: () => 1000,
      keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
      onChat: event => events.push(event),
    });
    try {
      const room = await createHumanRoom(manager, { accountId: HOST, displayName: '主持' }, {
        title: '竞态', roomKey: 'Night-26', seatCount: 5,
      });
      await manager.join(room.id, { accountId: player(1), displayName: 'p1' }, 'Night-26');
      armed = true;
      const send = manager.chatSend(room.id, player(1), { kind: 'public' }, 'race');
      // 第一次 find 结算、日志建好后停在复核上，此时解散房间。
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(finds).toBe(2);
      await manager.close(room.id, HOST);
      release();
      await expect(send).rejects.toMatchObject({ code: 'room-not-found' });
      expect(events).toHaveLength(0);
    } finally {
      manager.dispose();
    }
  });
});
