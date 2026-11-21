import { createHumanRoom, setTestPreset, startTestGame, TEST_SCRIPT } from './test-kit.js';
import type { AccountId, RoleId, RoomId } from '@ticktale/core';
import { roomViewSchema } from '@ticktale/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
} from '../src/index.js';
import type { FinishedGame, Room, RoomActor, RoomManager, RoomManagerDeps } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

const KEY = 'Night-26';
const host: RoomActor = { accountId: 'host' as AccountId, displayName: '房主' };
const bob: RoomActor = { accountId: 'bob' as AccountId, displayName: '鲍勃' };
const charlie: RoomActor = { accountId: 'charlie' as AccountId, displayName: '查理' };
const START_ROLES: readonly RoleId[] = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];

const managers: RoomManager[] = [];
afterEach(() => managers.splice(0).forEach(manager => manager.dispose()));

function kit(overrides: Partial<RoomManagerDeps> = {}) {
  const repository = createInMemoryRoomRepository();
  const clock = { time: 1000 };
  let nextRoom = 100000;
  let nextAi = 0;
  const deps: RoomManagerDeps = {
    repository,
    now: () => clock.time,
    roomId: () => String(++nextRoom) as RoomId,
    keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(),
    random: createTestRandom(7),
    gameId: createTestGameIds(),
    aiAvailable: async () => true,
    aiMemberId: () => `ai_${String(++nextAi).padStart(4, '0')}` as AccountId,
    // AI 主持房的自动化模式需要已绑定的裁决函数；测试角色没有夜间动作。
    decideStoryteller: () => async () => { throw new Error('unexpected storyteller decision'); },
    ...overrides,
  };
  const manager = createRoomManager(deps);
  managers.push(manager);
  return { manager, repository, clock };
}

/** AI 主持房：房主选 AI 说书人并坐 1 号。 */
async function aiRoom(manager: RoomManager, seatCount = 5, memberLimit?: number) {
  const room = await manager.create(host, { title: 'AI 房间', roomKey: KEY, seatCount, ...(memberLimit ? { memberLimit } : {}) });
  await manager.chooseStoryteller(room.id, host.accountId, 'ai');
  return manager.sit(room.id, host.accountId, 1);
}

function aiMembers<T extends { readonly ai?: true }>(room: { readonly members: readonly T[] }): readonly T[] {
  return room.members.filter(member => member.ai === true);
}

/** 真人主持房：房主为说书人，bob 坐 1 号，AI 填满其余座位后按预设开局。 */
async function startedHumanRoom(manager: RoomManager): Promise<RoomId> {
  const room = await createHumanRoom(manager, host, { title: '对局', roomKey: KEY, seatCount: 5 });
  await manager.join(room.id, bob, KEY);
  await manager.sit(room.id, bob.accountId, 1);
  await manager.fillAiSeats(room.id, host.accountId);
  await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
  START_ROLES.forEach((role, index) => setTestPreset(manager, room.id, index + 1, role));
  await startTestGame(manager, room.id, host.accountId).completed;
  return room.id;
}

describe('filling and clearing AI seats', () => {
  it('fills every empty seat in one commit and marks the members as AI', async () => {
    const { manager } = kit();
    const room = await aiRoom(manager);
    const before = room.version;
    const filled = await manager.fillAiSeats(room.id, host.accountId);

    expect(filled.version).toBe(before + 1);
    expect(filled.members).toHaveLength(5);
    expect(aiMembers(filled).map(member => [member.accountId, member.seat])).toEqual([
      ['ai_0001', 2], ['ai_0002', 3], ['ai_0003', 4], ['ai_0004', 5],
    ]);
    expect(filled.members.find(member => member.seat === 2)?.displayName).toBe('AI 玩家 2号');
    expect(roomViewSchema.parse(filled)).toEqual(filled);

    // 没有空座时幂等 no-op：不推进版本，也不再生成账号。
    expect((await manager.fillAiSeats(room.id, host.accountId)).version).toBe(filled.version);
  });

  it('stops at memberLimit when a custom cap is smaller than the seat count', async () => {
    const { manager } = kit();
    const room = await aiRoom(manager, 5, 3);
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    expect(filled.members).toHaveLength(3);
    expect(aiMembers(filled).map(member => member.seat)).toEqual([2, 3]);
    expect(roomViewSchema.safeParse(filled).success).toBe(true);
  });

  it('lets the storyteller fill a human-hosted room and checks the billing host', async () => {
    const owners: AccountId[] = [];
    const { manager } = kit({ aiAvailable: async (ownerId) => { owners.push(ownerId); return true; } });
    const room = await createHumanRoom(manager, host, { title: '真人房间', roomKey: KEY, seatCount: 4 });
    await manager.join(room.id, bob, KEY);
    await manager.sit(room.id, bob.accountId, 1);

    await expect(manager.fillAiSeats(room.id, bob.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    expect(aiMembers(filled).map(member => member.seat)).toEqual([2, 3, 4]);
    expect(owners).toEqual([host.accountId]);
  });

  it('rejects filling when the billing host has no model and in isolated runtimes', async () => {
    const unavailable = kit({ aiAvailable: async () => false });
    const room = await createHumanRoom(unavailable.manager, host, { title: '无模型', roomKey: KEY });
    await expect(unavailable.manager.fillAiSeats(room.id, host.accountId))
      .rejects.toMatchObject({ code: 'ai-model-unavailable' });

    const isolated = kit({ aiMemberId: undefined });
    const isolatedRoom = await createHumanRoom(isolated.manager, host, { title: '隔离', roomKey: KEY });
    await expect(isolated.manager.fillAiSeats(isolatedRoom.id, host.accountId))
      .rejects.toMatchObject({ code: 'forbidden' });
    // clear 只删除已有座位，不需要生成器；没有 AI 时保持幂等 no-op。
    expect((await isolated.manager.clearAiSeats(isolatedRoom.id, host.accountId)).version).toBe(isolatedRoom.version);
  });

  it('clears AI seats loaded into a runtime without the AI account generator', async () => {
    const source = kit();
    const room = await aiRoom(source.manager);
    await source.manager.fillAiSeats(room.id, host.accountId);
    const stored = (await source.repository.find(room.id))!;

    const isolated = kit({ aiMemberId: undefined });
    const loadedId = '777777' as RoomId;
    expect(await isolated.repository.insert({ ...stored, id: loadedId, version: 0 })).toBe(true);
    const cleared = await isolated.manager.clearAiSeats(loadedId, host.accountId);
    expect(cleared.members.map(member => member.accountId)).toEqual([host.accountId]);
    expect(cleared.members.some(member => member.ai)).toBe(false);
  });

  it('clears only AI members and is idempotent', async () => {
    const { manager } = kit();
    const room = await aiRoom(manager);
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    const human = filled.members.find(member => !member.ai)!;

    const cleared = await manager.clearAiSeats(room.id, host.accountId);
    expect(cleared.members).toEqual([human]);
    expect(cleared.version).toBe(filled.version + 1);
    expect((await manager.clearAiSeats(room.id, host.accountId)).version).toBe(cleared.version);
  });

  it('rejects a duplicate AI account id without committing a partial fill', async () => {
    // 第一次生成的 id 合法，第二次重复：中途失败不能留下半个补位结果。
    const { manager, repository } = kit({ aiMemberId: () => 'ai_dup_0001' as AccountId });
    const room = await aiRoom(manager);
    await expect(manager.fillAiSeats(room.id, host.accountId))
      .rejects.toMatchObject({ code: 'invalid-configuration' });

    const stored = (await repository.find(room.id))!;
    expect(stored.version).toBe(room.version);
    expect(stored.members.map(member => member.accountId)).toEqual([host.accountId]);
  });
});

describe('AI members and existing room operations', () => {
  it('rejects AI targets for authority, seat movement and bans', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '守卫', roomKey: KEY, seatCount: 5 });
    await manager.join(room.id, bob, KEY);
    await manager.sit(room.id, bob.accountId, 1);
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    const aiId = aiMembers(filled)[0]!.accountId;

    await expect(manager.transferHost(room.id, host.accountId, aiId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.transferStoryteller(room.id, host.accountId, aiId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.assignSeat(room.id, host.accountId, aiId, 1)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.removeFromSeat(room.id, host.accountId, aiId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.ban(room.id, host.accountId, aiId)).rejects.toMatchObject({ code: 'forbidden' });

    // AI 座位等价于可被说书人单独移除的座位。
    const kicked = await manager.kick(room.id, host.accountId, aiId);
    expect(kicked.members.some(member => member.accountId === aiId)).toBe(false);
    expect(roomViewSchema.safeParse(kicked).success).toBe(true);
  });

  it('keeps human kicks host-only while the storyteller may remove an AI seat', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '踢人', roomKey: KEY, seatCount: 5 });
    await manager.join(room.id, bob, KEY);
    await manager.sit(room.id, bob.accountId, 1);
    await manager.join(room.id, charlie, KEY);
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    const aiId = aiMembers(filled)[0]!.accountId;
    await manager.transferStoryteller(room.id, host.accountId, charlie.accountId);

    await expect(manager.kick(room.id, charlie.accountId, bob.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    const removedAi = await manager.kick(room.id, charlie.accountId, aiId);
    expect(removedAi.members.some(member => member.accountId === aiId)).toBe(false);
    const removedHuman = await manager.kick(room.id, host.accountId, bob.accountId);
    expect(removedHuman.members.some(member => member.accountId === bob.accountId)).toBe(false);
  });

  it('keeps AI seats when a human leaves while other humans remain', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '离开', roomKey: KEY, seatCount: 5 });
    await manager.join(room.id, bob, KEY);
    await manager.sit(room.id, bob.accountId, 1);
    await manager.join(room.id, charlie, KEY);
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    expect(aiMembers(filled)).toHaveLength(4);

    const spectatorLeft = await manager.leave(room.id, charlie.accountId);
    expect(spectatorLeft.version).toBe(filled.version + 1);
    expect(spectatorLeft.members.some(member => member.accountId === charlie.accountId)).toBe(false);
    expect(aiMembers(spectatorLeft).map(member => [member.accountId, member.seat])).toEqual([
      ['ai_0001', 2], ['ai_0002', 3], ['ai_0003', 4], ['ai_0004', 5],
    ]);
    expect(roomViewSchema.safeParse(spectatorLeft).success).toBe(true);

    const playerLeft = await manager.leave(room.id, bob.accountId);
    expect(playerLeft.members.some(member => member.accountId === bob.accountId)).toBe(false);
    expect(aiMembers(playerLeft)).toHaveLength(4);
    expect(playerLeft.members.map(member => member.accountId)).toEqual([
      host.accountId, 'ai_0001', 'ai_0002', 'ai_0003', 'ai_0004',
    ]);
    expect(roomViewSchema.safeParse(playerLeft).success).toBe(true);
  });

  it('closes the room when the last human leaves instead of demanding a host transfer', async () => {
    const disposed = new Set<RoomId>();
    const { manager, repository } = kit({ onRoomDisposed: id => disposed.add(id) });
    const room = await aiRoom(manager);
    await manager.fillAiSeats(room.id, host.accountId);
    const left = await manager.leave(room.id, host.accountId);
    expect(left).toMatchObject({ status: 'closed', members: [] });
    expect(roomViewSchema.safeParse(left).success).toBe(true);
    expect(await repository.find(room.id)).toBeUndefined();
    // 删房与 close/forceClose 走同一条清理入口。
    expect(disposed.has(room.id)).toBe(true);
  });

  it('removes an AI member when its seat is deleted and still unseats humans', async () => {
    const { manager } = kit();
    const room = await aiRoom(manager, 8);
    await manager.fillAiSeats(room.id, host.accountId);
    const removedAiSeat = await manager.removeSeat(room.id, host.accountId, 3);
    expect(removedAiSeat.seatCount).toBe(7);
    expect(removedAiSeat.members.filter(member => member.ai).map(member => [member.accountId, member.seat])).toEqual([
      ['ai_0001', 2], ['ai_0003', 3], ['ai_0004', 4], ['ai_0005', 5], ['ai_0006', 6], ['ai_0007', 7],
    ]);
    expect(roomViewSchema.safeParse(removedAiSeat).success).toBe(true);

    const human = await manager.removeSeat(room.id, host.accountId, 1);
    expect(human.members.find(member => member.accountId === host.accountId)?.seat).toBeNull();
    expect(roomViewSchema.safeParse(human).success).toBe(true);
  });

  it('drops out-of-range AI seats on shrink but never silently drops humans', async () => {
    const { manager } = kit();
    const room = await aiRoom(manager, 8);
    await manager.fillAiSeats(room.id, host.accountId);
    const shrunk = await manager.setSeatCount(room.id, host.accountId, 5);
    expect(shrunk.seatCount).toBe(5);
    expect(shrunk.members.map(member => member.seat)).toEqual([1, 2, 3, 4, 5]);
    expect(roomViewSchema.safeParse(shrunk).success).toBe(true);

    const other = kit();
    const humanRoom = await createHumanRoom(other.manager, host, { title: '人类超范围', roomKey: KEY, seatCount: 8 });
    await other.manager.join(humanRoom.id, bob, KEY);
    await other.manager.sit(humanRoom.id, bob.accountId, 8);
    // 房主是说书人（不占座）+ 8 号座的真人 + 1..7 号 AI。
    const filled = await other.manager.fillAiSeats(humanRoom.id, host.accountId);
    expect(filled.members).toHaveLength(9);
    await expect(other.manager.setSeatCount(humanRoom.id, host.accountId, 5)).rejects.toMatchObject({
      code: 'invalid-player-count',
    });
    expect((await other.manager.get(humanRoom.id, host.accountId)).version).toBe(filled.version);
  });
});

describe('AI seats through the game lifecycle', () => {
  it('starts the game, reports the started room and checks the host at start', async () => {
    const owners: AccountId[] = [];
    const started: Room[] = [];
    const { manager } = kit({
      aiAvailable: async (ownerId) => { owners.push(ownerId); return true; },
      onGameStarted: room => started.push(room),
    });
    const room = await aiRoom(manager);
    await manager.fillAiSeats(room.id, host.accountId);
    await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
    owners.length = 0;
    const { room: view } = await manager.startGame(room.id, host.accountId).completed;

    expect(owners).toEqual([host.accountId]);
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ id: room.id, hostId: host.accountId, status: 'playing', version: view.version });
    expect(aiMembers(started[0]!)).toHaveLength(4);
  });

  it('checks the model of the host at the moment the game starts', async () => {
    const owners: AccountId[] = [];
    const { manager } = kit({ aiAvailable: async (ownerId) => { owners.push(ownerId); return ownerId !== bob.accountId; } });
    const room = await aiRoom(manager);
    await manager.join(room.id, bob, KEY);
    await manager.fillAiSeats(room.id, host.accountId);
    await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
    await manager.transferHost(room.id, host.accountId, bob.accountId);
    owners.length = 0;

    await expect(manager.startGame(room.id, bob.accountId).completed)
      .rejects.toMatchObject({ code: 'ai-model-unavailable' });
    expect(owners).toEqual([bob.accountId]);
    expect((await manager.get(room.id, bob.accountId)).status).toBe('lobby');
  });

  it('ends the room before persisting results and marks AI players in the outcome', async () => {
    const events: string[] = [];
    let finished: FinishedGame | undefined;
    const { manager } = kit({
      onRoomEnded: () => events.push('ended'),
      onGameFinished: result => { events.push('finished'); finished = result; },
    });
    const room = await createHumanRoom(manager, host, { title: '终局', roomKey: KEY, seatCount: 5 });
    await manager.join(room.id, bob, KEY);
    await manager.sit(room.id, bob.accountId, 1);
    await manager.fillAiSeats(room.id, host.accountId);
    await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
    START_ROLES.forEach((role, index) => setTestPreset(manager, room.id, index + 1, role));
    await startTestGame(manager, room.id, host.accountId).completed;

    await manager.dispatch(room.id, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed;

    expect(events).toEqual(['ended', 'finished']);
    expect(finished!.players.map(player => player.seat)).toEqual([1, 2, 3, 4, 5]);
    expect(finished!.players.map(player => player.ai === true)).toEqual([false, true, true, true, true]);
    expect(finished!.players.find(player => player.seat === 2)?.displayName).toBe('AI 玩家 2号');
    expect((await manager.get(room.id, host.accountId)).status).toBe('finished');
  });

  it('disposes the room controller on lobby close, force close and TTL reclaim', async () => {
    const disposed = new Set<RoomId>();
    const { manager, clock } = kit({ onRoomDisposed: id => disposed.add(id) });

    const lobby = await createHumanRoom(manager, host, { title: '关房', roomKey: KEY });
    await manager.fillAiSeats(lobby.id, host.accountId);
    await manager.close(lobby.id, host.accountId);
    expect(disposed.has(lobby.id)).toBe(true);

    const forced = await startedHumanRoom(manager);
    disposed.clear();
    await manager.administration.forceClose(forced);
    expect(disposed.has(forced)).toBe(true);

    // TTL 回收同样走同一条清理入口。
    const finished = await startedHumanRoom(manager);
    await manager.dispatch(finished, host.accountId, {
      type: 'forceEnd', winner: 'good', reason: '测试终局',
    }).completed;
    disposed.clear();
    clock.time += 31 * 60_000;
    await manager.reclaimFinishedRooms();
    expect(disposed.has(finished)).toBe(true);
  });
});

describe('AI member projection validation', () => {
  it('requires AI members to occupy a seat and keeps them away from the host identity', async () => {
    const { manager } = kit();
    const room = await aiRoom(manager);
    const filled = await manager.fillAiSeats(room.id, host.accountId);
    expect(roomViewSchema.safeParse(filled).success).toBe(true);

    const ai = aiMembers(filled)[0]!;
    const unseated = { ...filled, members: filled.members.map(member => member.accountId === ai.accountId ? { ...member, seat: null } : member) };
    expect(roomViewSchema.safeParse(unseated).success).toBe(false);
    const hostIsAi = { ...filled, members: filled.members.map(member => member.accountId === host.accountId ? { ...member, ai: true as const } : member) };
    expect(roomViewSchema.safeParse(hostIsAi).success).toBe(false);
  });
});
