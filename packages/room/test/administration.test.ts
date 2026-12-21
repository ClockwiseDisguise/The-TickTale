import { createHumanRoom, setTestPreset, startTestGame } from './test-kit.js';
import type { AccountId, RoleId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type { RoomActor, RoomManagerDeps } from '../src/index.js';
import {
  createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT,
} from './test-kit.js';

const KEY = 'Night-26';
const host: RoomActor = { accountId: 'host' as AccountId, displayName: '房主' };
const ROLES: readonly RoleId[] = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];

function kit(overrides: Partial<RoomManagerDeps> = {}) {
  const repository = createInMemoryRoomRepository();
  const clock = { time: 1000 };
  let nextRoom = 100000;
  const manager = createRoomManager({
    repository,
    now: () => clock.time,
    roomId: () => String(++nextRoom) as RoomId,
    keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(),
    random: createTestRandom(7),
    gameId: createTestGameIds(),
    ...overrides,
  });
  return { manager, clock, administration: manager.administration };
}

/** 在给定 manager 上建一间已坐满 5 人并写好预设的房间；label 用于避免多间房复用账号。 */
async function prepareRoom(manager: ReturnType<typeof kit>['manager'], label: string) {
  const roomHost: RoomActor = label === 'a' ? host
    : { accountId: `${label}-host` as AccountId, displayName: `${label}房主` };
  const players: readonly RoomActor[] = Array.from({ length: 5 }, (_, index) => ({
    accountId: `${label}-p${index + 1}` as AccountId, displayName: `${label}玩家${index + 1}`,
  }));
  const room = await createHumanRoom(manager, roomHost, { title: `后台房间-${label}`, roomKey: KEY, seatCount: players.length });
  for (const [index, player] of players.entries()) {
    await manager.join(room.id, player, KEY);
    await manager.sit(room.id, player.accountId, index + 1);
  }
  await manager.setScript(room.id, roomHost.accountId, TEST_SCRIPT);
  for (const [index, role] of ROLES.entries()) {
    await setTestPreset(manager, room.id, index + 1, role);
  }
  return { roomId: room.id, roomHost };
}

async function prepared(deps: Partial<RoomManagerDeps> = {}, label = 'a') {
  const context = kit(deps);
  return { ...context, ...await prepareRoom(context.manager, label) };
}

describe('room administration', () => {
  it('lists surviving rooms with display names and never leaks the key hash', async () => {
    const { manager, clock, administration } = kit();
    const lobby = await createHumanRoom(manager, host, { title: '大厅房间', roomKey: KEY });

    clock.time = 2000;
    const playing = await prepareRoom(manager, 'play');
    await manager.transferHost(playing.roomId, playing.roomHost.accountId, 'play-p1' as AccountId);
    await startTestGame(manager, playing.roomId, playing.roomHost.accountId).completed;
    clock.time = 3000;
    const finished = await prepareRoom(manager, 'finish');
    await startTestGame(manager, finished.roomId, finished.roomHost.accountId).completed;
    await manager.dispatch(finished.roomId, finished.roomHost.accountId, {
      type: 'forceEnd', winner: 'good', reason: '后台测试',
    }).completed;
    clock.time = 4000;
    const closed = await createHumanRoom(manager, { accountId: 'closer' as AccountId, displayName: '关房者' }, { title: '已关房间', roomKey: KEY });
    await manager.close(closed.id, 'closer' as AccountId);

    const all = await administration.listAll();
    expect(all.total).toBe(3);
    expect(all.rooms.map((room) => room.id)).toEqual([finished.roomId, playing.roomId, lobby.id]);
    expect(all.rooms.map((room) => room.status)).toEqual(['finished', 'playing', 'lobby']);
    await expect(manager.get(closed.id, 'closer' as AccountId)).rejects.toMatchObject({ code: 'room-not-found' });

    const lobbyView = all.rooms.find((room) => room.id === lobby.id)!;
    expect(lobbyView).toMatchObject({
      title: '大厅房间', hostId: 'host', hostDisplayName: '房主',
      storyteller: { kind: 'human', accountId: 'host' }, storytellerDisplayName: '房主',
      memberCount: 1, occupiedSeats: 0, hasActiveGame: false, script: null,
    });
    expect(lobbyView).not.toHaveProperty('keyHash');
    expect(lobbyView).not.toHaveProperty('bannedAccountIds');
    expect(lobbyView).not.toHaveProperty('members');

    const playingView = all.rooms.find((room) => room.id === playing.roomId)!;
    expect(playingView).toMatchObject({ hostDisplayName: 'play玩家1', starterDisplayName: 'play房主' });
    expect(playingView).toMatchObject({ status: 'playing', hasActiveGame: true, memberCount: 6, occupiedSeats: 5 });
    expect(playingView.script).toEqual({ id: 'test-script', name: '测试剧本' });
    const finishedView = all.rooms.find((room) => room.id === finished.roomId)!;
    expect(finishedView).toMatchObject({ status: 'finished', hasActiveGame: false, memberCount: 6 });

    const filtered = await administration.listAll({ status: 'playing' });
    expect(filtered.total).toBe(1);
    expect(filtered.rooms.map((room) => room.id)).toEqual([playing.roomId]);
    const page = await administration.listAll({ offset: 1, limit: 2 });
    expect(page.total).toBe(3);
    expect(page.rooms).toHaveLength(2);
    await expect(administration.listAll({ limit: 101 })).rejects.toMatchObject({ code: 'invalid-room' });
    manager.dispose();
  });

  it('force-closes a lobby and removes it from the repository', async () => {
    const { manager, administration } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, { accountId: 'guest' as AccountId, displayName: '客人' }, KEY);

    const closed = await administration.forceClose(room.id);
    expect(closed).toMatchObject({ id: room.id, status: 'closed', memberCount: 0, occupiedSeats: 0, hasActiveGame: false, version: room.version + 1 });
    await expect(manager.join(room.id, { accountId: 'other' as AccountId, displayName: '他人' }, KEY))
      .rejects.toMatchObject({ code: 'room-not-found' });
    await expect(administration.forceClose(room.id)).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(administration.forceClose('999999' as RoomId)).rejects.toMatchObject({ code: 'room-not-found' });
    manager.dispose();
  });

  it('closes a playing room through the reclaim transition and drops its session', async () => {
    const { manager, administration, roomId, roomHost } = await prepared();
    await startTestGame(manager, roomId, roomHost.accountId).completed;
    const closed = await administration.forceClose(roomId);
    expect(closed).toMatchObject({ status: 'closed', memberCount: 0, hasActiveGame: false });
    await expect(manager.get(roomId, roomHost.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(administration.forceClose(roomId)).rejects.toMatchObject({ code: 'room-not-found' });
    manager.dispose();
  });

  it('force-closes a room suspended on a decision and abandons it', async () => {
    const registry = createTestRegistry();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    registry.register({
      id: 'imp', team: 'demon', firstNightOrder: 1, hooks: {
        onFirstNight: async ctx => { await gate; await ctx.storyteller.decide({ type: 'freeform', prompt: '继续？', schema: { parse: String } }); },
      },
    });
    const { manager, administration, roomId, roomHost } = await prepared({ registry });
    await startTestGame(manager, roomId, roomHost.accountId).completed;
    const firstNight = manager.dispatch(roomId, roomHost.accountId, { type: 'enterNight' });
    await firstNight.accepted;

    release();
    await (async () => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        const decisions = await manager.pendingDecisions(roomId, roomHost.accountId).catch(() => []);
        if (decisions.length > 0) return decisions;
      }
      throw new Error('decision never opened');
    })();

    const closed = await administration.forceClose(roomId);
    expect(closed).toMatchObject({ status: 'closed', memberCount: 0, hasActiveGame: false });
    await expect(firstNight.completed).rejects.toThrow();
    await expect(manager.get(roomId, roomHost.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
    manager.dispose();
  });
});
