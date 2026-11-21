import { createHumanRoom, setTestPreset, startTestGame } from './test-kit.js';
import type { AccountId, RoomId } from '@ticktale/core';
import { describe, expect, it, vi } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type { RoomChatEvent } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

const HOST = 'host' as AccountId;
const SPECTATOR = 'spec' as AccountId;
const ROLES = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const;
const CHAT_PAGE = 100;

const player = (seat: number) => `p${seat}` as AccountId;

async function setup(options: { finishedRoomTtlMs?: number; playerAvatar?: string } = {}) {
  const clock = { value: 1000 };
  const events: RoomChatEvent[] = [];
  const onChange = vi.fn();
  const manager = createRoomManager({
    repository: createInMemoryRoomRepository(), registry: createTestRegistry(), random: createTestRandom(),
    roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => clock.value,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    onChange, onChat: event => events.push(event),
    ...(options.finishedRoomTtlMs === undefined ? {} : { finishedRoomTtlMs: options.finishedRoomTtlMs }),
  });
  let room = await createHumanRoom(manager, { accountId: HOST, displayName: '主持' }, {
    title: '聊天', roomKey: 'Night-26', seatCount: 5,
  });
  await manager.join(room.id, { accountId: SPECTATOR, displayName: '观众' }, 'Night-26');
  for (let seat = 1; seat <= 5; seat += 1) {
    const accountId = player(seat);
    await manager.join(room.id, { accountId, displayName: accountId, ...(seat === 1 && options.playerAvatar ? { avatar: options.playerAvatar } : {}) }, 'Night-26');
    room = await manager.sit(room.id, accountId, seat);
  }
  await manager.setScript(room.id, HOST, { id: 'custom', name: 'Custom', roles: [...ROLES], minPlayers: 5, maxPlayers: 5 });
  for (const [index, role] of ROLES.entries()) await setTestPreset(manager, room.id, index + 1, role);
  return { manager, roomId: room.id, events, onChange, clock };
}

async function start(fixture: Awaited<ReturnType<typeof setup>>) {
  await startTestGame(fixture.manager, fixture.roomId, HOST).completed;
  fixture.onChange.mockClear();
  fixture.events.length = 0;
}

describe('room manager chat', () => {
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
    const f = await setup(); await start(f);
    const send = (id: string, body: string) => f.manager.chatSend(f.roomId, player(1), { kind: 'public' }, body, id);
    try {
      await Promise.all([send('group-1-0', '我先不报'), send('group-1-0', '我先不报')]);
      await expect(send('group-1-0', '我是圣徒')).rejects.toBeDefined();
      await send('group-2-0', '我先不报');
      expect(f.events.map(event => event.entry.body)).toEqual(['我先不报', '我先不报']);
      expect(f.events.map(event => event.operationId)).toEqual(['group-1-0', 'group-2-0']);
    } finally { f.manager.dispose(); }
  });
  it('records the authenticated member avatar in chat history and push events', async () => {
    const avatar = '/api/avatars/p1/0123456789abcdef.png';
    const fixture = await setup({ playerAvatar: avatar });
    const { manager, roomId } = fixture;
    try {
      await start(fixture);
      await manager.chatSend(roomId, player(1), { kind: 'public' }, 'hello');
      expect(fixture.events[0]?.entry.sender.avatar).toBe(avatar);
      const page = await manager.getChatHistory(roomId, HOST, { kind: 'public' }, 0, CHAT_PAGE);
      expect(page.entries[0]?.sender.avatar).toBe(avatar);
      await manager.chatSend(roomId, player(2), { kind: 'direct', peerAccountId: player(1) }, 'hello again');
      expect(fixture.events[1]?.entry.recipient?.avatar).toBe(avatar);
    } finally { manager.dispose(); }
  });

  it('rejects chat before a game session exists', async () => {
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
      await expect(manager.chatSend(room.id, player(1), { kind: 'public' }, 'hello'))
        .rejects.toMatchObject({ code: 'game-not-started' });
      await expect(manager.getChatHistory(room.id, player(1), { kind: 'public' }, 0, CHAT_PAGE))
        .rejects.toMatchObject({ code: 'game-not-started' });
    } finally {
      manager.dispose();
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
      let active = true;
      const write = fixture.manager.chatSend(fixture.roomId, player(1), {kind:'public'}, '过期尾句', 'tail', () => active);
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
});
