import { createHumanRoom, setTestPreset, startTestGame, TEST_SCRIPT } from './test-kit.js';
import type { AccountId, RoomId } from '@ticktale/core';
import { listRoomsResponseSchema, roomViewSchema } from '@ticktale/protocol';
import { describe, expect, it } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager, JOIN_FAILURE_LIMIT,
} from '../src/index.js';
import type { RoomKeyHasher } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

const host = { accountId: 'host' as AccountId, displayName: '房主' };
const bob = { accountId: 'bob' as AccountId, displayName: '鲍勃' };
const charlie = { accountId: 'charlie' as AccountId, displayName: '查理' };
const dave = { accountId: 'dave' as AccountId, displayName: '戴夫' };
const KEY = 'Night-26';

function kit() {
  const repository = createInMemoryRoomRepository();
  const clock = { time: 1000 };
  let nextId = 100000;
  let nextToken = 0;
  const deps = {
    repository, now: () => clock.time, roomId: () => String(++nextId) as RoomId,
    inviteToken: () => `invite-${++nextToken}`,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(), random: createTestRandom(), gameId: createTestGameIds(),
    aiAvailable: async () => true,
  };
  return { repository, clock, deps, manager: createRoomManager(deps) };
}

describe('room lobby', () => {
  it('keeps stable identities through middle removal, truncation and regrowth', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '座位编号', roomKey: KEY, seatCount: 8 });
    const ids = room.seatIds!;
    expect(ids).toHaveLength(8);
    const removed = await manager.removeSeat(room.id, host.accountId, 2);
    expect(removed).toMatchObject({ seatIds: ids.filter((_, i) => i !== 1) });
    const retained = [ids[0], ...ids.slice(2, 6)];
    expect(await manager.setSeatCount(room.id, host.accountId, 5)).toMatchObject({ seatIds: retained });
    const grown = await manager.setSeatCount(room.id, host.accountId, 8);
    const grownIds = grown.seatIds!;
    expect(grownIds.slice(0, 5)).toEqual(retained);
    expect(grownIds.slice(5).every(id => !ids.includes(id))).toBe(true);
    expect(new Set(grownIds).size).toBe(8);
    expect(roomViewSchema.safeParse(grown).success).toBe(true);
    const added = await manager.addSeat(room.id, host.accountId);
    expect(added.seatIds?.slice(0, 8)).toEqual(grownIds);
    expect(new Set(added.seatIds).size).toBe(9);
    expect(roomViewSchema.safeParse(added).success).toBe(true);
  });

  it('gives legacy rooms stable identities without changing other seats', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '旧房间', roomKey: KEY, seatCount: 7 });
    const stored = (await repository.find(room.id))!;
    delete stored.seatIds;
    stored.version++;
    await repository.save(stored, room.version);
    const before = await manager.get(room.id, host.accountId);
    expect(before.seatIds).toEqual(room.seatIds);
    const after = await manager.removeSeat(room.id, host.accountId, 3);
    expect(after.seatIds).toEqual(room.seatIds!.filter((_, i) => i !== 2));
  });

  it('creates a lobby hosted by the creator as human storyteller', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: ' 今晚的钟楼 ', roomKey: KEY });
    expect(room).toEqual({
      id: '100001', title: '今晚的钟楼', status: 'lobby', hostId: 'host',
      hasKey: true, allowGuests: true, linksEnabled: true,
      storyteller: { kind: 'human', accountId: 'host' },
      seatCount: 5, memberLimit: 32, spectatorVisibility: 'public', createdAt: 1000, updatedAt: 1000, version: 0,
      seatIds: ['seat-1', 'seat-2', 'seat-3', 'seat-4', 'seat-5'],
      members: [{ ...host, seat: null, joinedAt: 1000 }],
    });
    expect(roomViewSchema.parse(room)).toEqual(room);
  });

  it('carries each member avatar through the public room projection', async () => {
    const { manager, clock } = kit();
    const avatar = '/api/avatars/host/0123456789abcdef.png';
    const room = await createHumanRoom(manager, { ...host, avatar }, { title: '头像房间', roomKey: KEY });
    expect(room.members[0]).toMatchObject({ accountId: 'host', avatar });
    clock.time = 2000;
    const joined = await manager.join(room.id, { ...bob, avatar: '/api/avatars/bob/fedcba9876543210.webp' }, KEY);
    expect(joined.members[1]).toMatchObject({ accountId: 'bob', avatar: '/api/avatars/bob/fedcba9876543210.webp' });
    expect(roomViewSchema.parse(joined)).toEqual(joined);
  });

  it('freezes the avatar frame id at join and keeps it on rejoin', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, { ...host, avatarFrameId: 'frame-host' }, { title: '头像框房间', roomKey: KEY });
    expect(room.members[0]).toMatchObject({ accountId: 'host', avatarFrameId: 'frame-host' });
    expect(room.members[0]).not.toHaveProperty('avatar');
    const joined = await manager.join(room.id, { ...bob, avatarFrameId: 'frame-bob' }, KEY);
    expect(joined.members[1]).toMatchObject({ accountId: 'bob', avatarFrameId: 'frame-bob' });
    // 重连/改选不覆盖已冻结的成员快照。
    expect(await manager.join(room.id, { ...bob, avatarFrameId: 'frame-other' }, KEY))
      .toMatchObject({ members: [expect.objectContaining({ avatarFrameId: 'frame-host' }), expect.objectContaining({ avatarFrameId: 'frame-bob' })] });
    expect(roomViewSchema.parse(joined)).toEqual(joined);
  });

  it('freezes the bubble theme id at join and keeps it on rejoin', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, { ...host, bubbleThemeId: 'theme-host' }, { title: '气泡主题房间', roomKey: KEY });
    expect(room.members[0]).toMatchObject({ accountId: 'host', bubbleThemeId: 'theme-host' });
    const joined = await manager.join(room.id, { ...bob, bubbleThemeId: 'theme-bob' }, KEY);
    expect(joined.members[1]).toMatchObject({ accountId: 'bob', bubbleThemeId: 'theme-bob' });
    // 重连/改选不覆盖已冻结的成员快照。
    expect(await manager.join(room.id, { ...bob, bubbleThemeId: 'theme-other' }, KEY))
      .toMatchObject({ members: [expect.objectContaining({ bubbleThemeId: 'theme-host' }), expect.objectContaining({ bubbleThemeId: 'theme-bob' })] });
    expect(roomViewSchema.parse(joined)).toEqual(joined);
  });

  it('freezes the card back id at join and omits it when unselected', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, { ...host, cardBackId: 'back-host' }, { title: '牌背房间', roomKey: KEY });
    expect(room.members[0]).toMatchObject({ accountId: 'host', cardBackId: 'back-host' });
    const joined = await manager.join(room.id, bob, KEY);
    expect(joined.members[1]).not.toHaveProperty('cardBackId');
    // 重连/改选不覆盖已冻结的成员快照。
    expect(await manager.join(room.id, { ...bob, cardBackId: 'back-other' }, KEY))
      .toMatchObject({ members: [expect.objectContaining({ cardBackId: 'back-host' }), expect.objectContaining({ accountId: 'bob' })] });
    expect(roomViewSchema.parse(joined)).toEqual(joined);
    await expect(manager.join(room.id, { ...bob, cardBackId: 'bad id' }, KEY))
      .rejects.toMatchObject({ code: 'invalid-room' });
  });

  it.each([
    { title: '  ', roomKey: KEY }, { title: 'x\n', roomKey: KEY }, { title: '铃'.repeat(65), roomKey: KEY },
    { title: '房间', seatCount: 0, roomKey: KEY }, { title: '房间', seatCount: 21, roomKey: KEY },
    { title: '房间', memberLimit: 1, roomKey: KEY }, { title: '房间', memberLimit: 65, roomKey: KEY },
    { title: '房间', roomKey: 'abc' }, { title: '房间', roomKey: 'x'.repeat(17) },
    { title: '房间', roomKey: '密码1234' }, { title: '房间', roomKey: 'key with space' },
  ])('rejects invalid creation before persisting: %j', async (input) => {
    const { manager, repository } = kit();
    await expect(createHumanRoom(manager, host, input)).rejects.toMatchObject({ code: 'invalid-room' });
    expect(await repository.list()).toEqual([]);
  });

  it('joins as a spectator, reads only as a member and preserves idempotent joins', async () => {
    const { manager, clock } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await expect(manager.get(room.id, bob.accountId)).rejects.toMatchObject({ code: 'not-member' });
    clock.time = 2000;
    const joined = await manager.join(room.id, bob, KEY);
    expect(joined.members[1]).toEqual({ ...bob, seat: null, joinedAt: 2000 });
    expect(joined.version).toBe(1);
    expect(await manager.join(room.id, bob, KEY)).toEqual(joined);
    expect(await manager.get(room.id, bob.accountId)).toEqual(joined);
  });

  it('does not exceed capacity when two members join concurrently', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', memberLimit: 2, roomKey: KEY });
    const results = await Promise.allSettled([manager.join(room.id, bob, KEY), manager.join(room.id, charlie, KEY)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'room-full' } });
    expect((await manager.get(room.id, host.accountId)).members).toHaveLength(2);
  });

  it('lists bounded public summaries while excluding closed rooms and rooms that banned the viewer', async () => {
    const { manager } = kit();
    const first = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    const second = await createHumanRoom(manager, charlie, { title: '第二间', roomKey: KEY });
    await manager.ban(first.id, host.accountId, bob.accountId);
    const summaries = await manager.list(bob.accountId);
    expect(summaries).toEqual([{ id: second.id, title: '第二间', memberCount: 1, memberLimit: 32, occupiedSeats: 0, seatCount: 5, createdAt: 1000 }]);
    expect(listRoomsResponseSchema.parse(summaries)).toEqual(summaries);
    expect(await manager.list(host.accountId, { offset: 1, limit: 1 })).toEqual(summaries);
    await manager.close(second.id, charlie.accountId);
    expect(await manager.list(bob.accountId)).toEqual([]);
  });

  it('requires transfer before a host or storyteller leaves a populated room', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.join(room.id, charlie, KEY);
    await expect(manager.leave(room.id, host.accountId)).rejects.toMatchObject({ code: 'must-transfer-host' });
    await manager.transferHost(room.id, host.accountId, bob.accountId);
    await expect(manager.leave(room.id, host.accountId)).rejects.toMatchObject({ code: 'must-transfer-storyteller' });
    await manager.transferStoryteller(room.id, host.accountId, charlie.accountId);
    const left = await manager.leave(room.id, host.accountId);
    expect(left.members.map((member) => member.accountId)).toEqual(['bob', 'charlie']);
    expect(roomViewSchema.safeParse(left).success).toBe(true);
  });

  it('closes when the final member leaves and rejects subsequent lobby operations', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const closed = await manager.leave(room.id, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [], version: room.version });
    expect(roomViewSchema.safeParse(closed).success).toBe(true);
    await expect(manager.join(room.id, bob, KEY)).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(manager.get(room.id, host.accountId)).rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('only permits the host to close and clears the whole lobby', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await expect(manager.close(room.id, bob.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    const closed = await manager.close(room.id, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [], version: 1 });
    expect(await manager.list(host.accountId)).toEqual([]);
  });

  it('renames the room for the host in the lobby and during play', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '旧房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await expect(manager.rename(room.id, bob.accountId, '别名')).rejects.toMatchObject({ code: 'forbidden' });
    const before = await manager.get(room.id, host.accountId);
    const renamed = await manager.rename(room.id, host.accountId, '  新房间  ');
    expect(renamed).toMatchObject({ title: '新房间', version: before.version + 1 });
    expect(roomViewSchema.safeParse(renamed).success).toBe(true);
    expect(await manager.rename(room.id, host.accountId, '新房间')).toMatchObject({ version: renamed.version });
    const stored = (await repository.find(room.id))!;
    await repository.save({ ...stored, status: 'playing', version: stored.version + 1 }, stored.version);
    expect(await manager.rename(room.id, host.accountId, '局中改名')).toMatchObject({ title: '局中改名', status: 'playing' });
    await expect(manager.rename(room.id, host.accountId, '')).rejects.toMatchObject({ code: 'invalid-room' });
    expect((await manager.get(room.id, host.accountId)).title).toBe('局中改名');
  });

  it('rotates the room key for the host only in the lobby', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '改密钥', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await expect(manager.setKey(room.id, bob.accountId, 'Next-27')).rejects.toMatchObject({ code: 'forbidden' });
    const before = await manager.get(room.id, host.accountId);
    const rotated = await manager.setKey(room.id, host.accountId, 'Next-27');
    expect(rotated).toMatchObject({ version: before.version + 1 });
    expect(rotated).not.toHaveProperty('keyHash');
    const stored = (await repository.find(room.id))!;
    expect(stored.keyHash).toBe('test-hash:Next-27');
    expect(stored.keyHash).not.toBe('Next-27');
    // Argon2 摘要带随机盐，同钥必须靠 verify 判等，保持幂等且不升版本。
    expect(await manager.setKey(room.id, host.accountId, 'Next-27')).toMatchObject({ version: rotated.version });
    await expect(manager.join(room.id, charlie, KEY)).rejects.toMatchObject({ code: 'wrong-room-key' });
    expect((await manager.join(room.id, charlie, 'Next-27')).members).toHaveLength(3);
    await expect(manager.setKey(room.id, host.accountId, 'bad key')).rejects.toMatchObject({ code: 'invalid-room' });
    expect((await repository.find(room.id))!.keyHash).toBe('test-hash:Next-27');
    const playing = (await repository.find(room.id))!;
    await repository.save({ ...playing, status: 'playing', version: playing.version + 1 }, playing.version);
    await expect(manager.setKey(room.id, host.accountId, 'Later-28')).rejects.toMatchObject({ code: 'room-started' });
  });
});

describe('guest access and room invitations', () => {
  const guest = { ...bob, guest: true as const };
  const unavailable = { code: 'invitation-not-available' };

  it('hides keyless rooms, omits the digest and follows key changes on the same normal link', async () => {
    const { manager, deps, repository } = kit();
    const hash = deps.keys.hash;
    deps.keys.hash = async () => { throw new Error('unexpected hash'); };
    const room = await manager.create(guest, { title: '周五' });
    expect(room).toMatchObject({ hasKey: false, allowGuests: true, linksEnabled: true, members: [guest] });
    expect(await repository.find(room.id)).not.toHaveProperty('keyHash');
    expect(await manager.list(host.accountId)).toEqual([]);
    await expect(manager.share(room.id, guest.accountId, 'bypass')).rejects.toMatchObject(unavailable);
    const normal = await manager.share(room.id, guest.accountId, 'normal');
    expect(await manager.preview(normal)).toEqual({ room, bypass: false });
    expect((await manager.join(room.id, host)).members).toHaveLength(2);
    deps.keys.hash = hash;
    await manager.setKey(room.id, guest.accountId, KEY);
    expect(await manager.list(host.accountId)).toMatchObject([{ id: room.id }]);
    const bypass = await manager.share(room.id, guest.accountId, 'bypass');
    await manager.setKey(room.id, guest.accountId, 'Next-Key');
    await expect(manager.preview(bypass)).rejects.toMatchObject(unavailable);
    await expect(manager.join(room.id, charlie, KEY, normal)).rejects.toMatchObject({ code: 'wrong-room-key' });
    await manager.join(room.id, charlie, 'Next-Key', normal);
    const nextBypass = await manager.share(room.id, guest.accountId, 'bypass');
    await manager.setKey(room.id, guest.accountId, null);
    expect(await repository.find(room.id)).not.toHaveProperty('keyHash');
    await expect(manager.join(room.id, dave, undefined, nextBypass)).rejects.toMatchObject(unavailable);
    expect((await manager.join(room.id, dave, undefined, normal)).members).toHaveLength(4);
  });

  it('retries a duplicate short code without changing the original invitation permissions', async () => {
    const { deps } = kit();
    const codes = ['Rn3Zqm4s', 'Rn3Zqm4s', 'K2P8Qx6a'];
    const manager = createRoomManager({ ...deps, inviteToken: () => codes.shift()! });
    const room = await manager.create(host, { title: '邀请', roomKey: KEY });
    const normal = await manager.share(room.id, host.accountId, 'normal');
    const bypass = await manager.share(room.id, host.accountId, 'bypass');
    expect(await manager.preview(normal)).toMatchObject({ bypass: false });
    expect(await manager.preview(bypass)).toMatchObject({ bypass: true });
  });

  it('issues independent reusable links without publishing credentials or charging missing keys', async () => {
    const { manager, repository } = kit();
    const room = await manager.create(host, { title: '邀请', roomKey: KEY });
    const normal = await manager.share(room.id, host.accountId, 'normal');
    const bypass = await manager.share(room.id, host.accountId, 'bypass');
    expect(normal).not.toBe(bypass);
    expect(await manager.share(room.id, host.accountId, 'normal')).toBe(normal);
    expect(await manager.share(room.id, host.accountId, 'bypass')).toBe(bypass);
    expect(await manager.preview(bypass)).toEqual({ room, bypass: true });
    expect(JSON.stringify(await repository.find(room.id))).not.toContain(bypass);
    for (let attempt = 0; attempt <= JOIN_FAILURE_LIMIT; attempt++) {
      await expect(manager.join(room.id, bob, undefined, normal)).rejects.toMatchObject({ code: 'room-key-required' });
    }
    await manager.join(room.id, bob, KEY, normal);
    await manager.join(room.id, charlie, undefined, bypass);
    expect((await manager.join(room.id, dave, undefined, bypass)).members).toHaveLength(4);
  });

  it('reserves link controls to the host and permanently revokes selected credentials', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '邀请', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await expect(manager.share(room.id, bob.accountId, 'bypass')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.access(room.id, bob.accountId, { resetBypass: true })).rejects.toMatchObject({ code: 'forbidden' });
    const normal = await manager.share(room.id, host.accountId, 'normal');
    const original = await manager.share(room.id, host.accountId, 'bypass');
    await manager.access(room.id, host.accountId, { resetBypass: true });
    await expect(manager.join(room.id, charlie, KEY, original)).rejects.toMatchObject(unavailable);
    const reset = await manager.share(room.id, host.accountId, 'bypass');
    expect(reset).not.toBe(original);
    await manager.transferHost(room.id, host.accountId, bob.accountId);
    await expect(manager.preview(reset)).rejects.toMatchObject(unavailable);
    expect(await manager.preview(normal)).toMatchObject({ room: { hostId: bob.accountId } });
    const fresh = await manager.share(room.id, bob.accountId, 'bypass');
    await manager.access(room.id, bob.accountId, { linksEnabled: false });
    await expect(manager.share(room.id, bob.accountId, 'normal')).rejects.toMatchObject(unavailable);
    await manager.joinByInvitation(room.id, charlie);
    await manager.access(room.id, bob.accountId, { linksEnabled: true });
    for (const token of [normal, fresh]) await expect(manager.preview(token)).rejects.toMatchObject(unavailable);
    await manager.join(room.id, dave, KEY);
  });

  it('checks guest access, bans, capacity, membership and game state even with a bypass link', async () => {
    const { manager, repository } = kit();
    const room = await manager.create(host, { title: '限制', roomKey: KEY, memberLimit: 2 });
    const token = await manager.share(room.id, host.accountId, 'bypass');
    await manager.access(room.id, host.accountId, { allowGuests: false });
    await expect(manager.join(room.id, guest, undefined, token)).rejects.toMatchObject({ code: 'guest-not-allowed' });
    await expect(manager.join(room.id, guest, KEY)).rejects.toMatchObject({ code: 'guest-not-allowed' });
    await manager.access(room.id, host.accountId, { allowGuests: true });
    await manager.join(room.id, guest, undefined, token);
    await manager.sit(room.id, guest.accountId, 2);
    await manager.access(room.id, host.accountId, { allowGuests: false });
    expect((await manager.join(room.id, guest)).members[1]).toMatchObject({ ...guest, seat: 2 });
    await expect(manager.join(room.id, charlie, undefined, token)).rejects.toMatchObject({ code: 'room-full' });
    const other = await manager.create(dave, { title: '别处' });
    await expect(manager.join(room.id, dave, undefined, token)).rejects.toMatchObject({ code: 'active-room' });
    await expect(manager.join(other.id, charlie, undefined, token)).rejects.toMatchObject(unavailable);
    await manager.ban(room.id, host.accountId, guest.accountId);
    await manager.access(room.id, host.accountId, { allowGuests: true });
    await expect(manager.join(room.id, guest, undefined, token)).rejects.toMatchObject({ code: 'banned' });
    const stored = (await repository.find(room.id))!;
    await repository.save({ ...stored, status: 'playing', version: stored.version + 1 }, stored.version);
    await expect(manager.join(room.id, charlie, undefined, token)).rejects.toMatchObject({ code: 'room-started' });
    await expect(manager.access(room.id, host.accountId, { linksEnabled: false })).rejects.toMatchObject({ code: 'room-started' });
  });

  it('refuses expired links when the same room code is immediately reused', async () => {
    const { deps } = kit();
    const manager = createRoomManager({ ...deps, roomId: () => '123456' as RoomId });
    const room = await manager.create(host, { title: '邀请', roomKey: KEY });
    const normal = await manager.share(room.id, host.accountId, 'normal');
    const bypass = await manager.share(room.id, host.accountId, 'bypass');
    await manager.close(room.id, host.accountId);
    await expect(manager.preview(normal)).rejects.toMatchObject(unavailable);
    await manager.create(host, { title: '邀请', roomKey: KEY });
    for (const token of [normal, bypass]) await expect(manager.join(room.id, bob, KEY, token)).rejects.toMatchObject(unavailable);
  });

  it('hands expired lobby duties to a remaining human and reclaims empty guest rooms', async () => {
    const { manager } = kit();
    const room = await manager.create(guest, { title: '移交', roomKey: KEY });
    const normal = await manager.share(room.id, guest.accountId, 'normal');
    const bypass = await manager.share(room.id, guest.accountId, 'bypass');
    await manager.join(room.id, host, KEY);
    await manager.sit(room.id, host.accountId, 1);
    await manager.join(room.id, { ...charlie, guest: true }, KEY);
    const empty = await manager.create({ ...dave, guest: true }, { title: '无人' });
    const expired = await manager.share(empty.id, dave.accountId, 'normal');
    await manager.reclaimExpiredGuests(id => id === charlie.accountId);
    expect((await manager.preview(normal)).room).toMatchObject({
      hostId: host.accountId, storyteller: { kind: 'human', accountId: charlie.accountId },
      members: [{ ...host, seat: 1 }, { ...charlie, guest: true, seat: null }],
    });
    await expect(manager.preview(bypass)).rejects.toMatchObject(unavailable);
    await expect(manager.preview(expired)).rejects.toMatchObject(unavailable);
    expect(await manager.active(dave.accountId)).toBeNull();
    await manager.reclaimExpiredGuests(() => false);
    expect(await manager.get(room.id, host.accountId)).toMatchObject({
      storyteller: { kind: 'human', accountId: host.accountId }, members: [{ ...host, seat: null }],
    });
  });

  it('allows a new guest host to remove inherited AI but not to start using it', async () => {
    const { deps } = kit();
    const manager = createRoomManager({ ...deps, aiMemberId: () => 'bot' as AccountId });
    const room = await manager.create(host, { title: '移交' });
    await manager.join(room.id, guest);
    await manager.chooseStoryteller(room.id, host.accountId, 'ai');
    await manager.addAiAtSeat(room.id, host.accountId, 1);
    await manager.transferHost(room.id, host.accountId, guest.accountId);
    await expect(manager.startGame(room.id, guest.accountId).completed).rejects.toMatchObject({ code: 'forbidden' });
    await manager.chooseStoryteller(room.id, guest.accountId, 'human');
    await expect(manager.chooseStoryteller(room.id, guest.accountId, 'ai')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.fillAiSeats(room.id, guest.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await manager.clearAiSeats(room.id, guest.accountId)).members).toHaveLength(2);
  });

  it('preserves live games with expired players but releases a game that lost its storyteller', async () => {
    const { manager } = kit();
    const room = await manager.create(guest, { title: '体验局' });
    const token = await manager.share(room.id, guest.accountId, 'normal');
    await manager.setScript(room.id, guest.accountId, TEST_SCRIPT);
    const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const;
    for (const [i, role] of roles.entries()) {
      const player = { accountId: `p${i}` as AccountId, displayName: `玩家${i}` };
      await manager.join(room.id, i === 0 ? { ...player, guest: true } : player);
      await manager.sit(room.id, player.accountId, i + 1);
      setTestPreset(manager, room.id, i + 1, role);
    }
    await startTestGame(manager, room.id, guest.accountId).completed;
    await manager.reclaimExpiredGuests(id => id === guest.accountId);
    expect((await manager.get(room.id, guest.accountId)).members).toHaveLength(6);
    await manager.reclaimExpiredGuests(() => false);
    await expect(manager.preview(token)).rejects.toMatchObject(unavailable);
    expect(await manager.active('p1' as AccountId)).toBeNull();
  });

  it.each(['rotate', 'disable', 'reuse'] as const)('rechecks the current room, key and link after slow verification during %s', async action => {
    const { deps } = kit();
    const manager = createRoomManager({ ...deps, roomId: () => '123456' as RoomId });
    const room = await manager.create(host, { title: '并发', roomKey: KEY });
    const normal = await manager.share(room.id, host.accountId, 'normal');
    const verify = deps.keys.verify;
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const pending = new Promise<void>(resolve => { release = resolve; });
    deps.keys.verify = async (key, hash) => {
      if (key === KEY) { entered(); await pending; }
      return verify(key, hash);
    };
    const join = manager.join(room.id, bob, KEY, action === 'reuse' ? undefined : normal);
    await started;
    if (action === 'rotate') await manager.setKey(room.id, host.accountId, 'Next-Key');
    if (action === 'disable') await manager.access(room.id, host.accountId, { linksEnabled: false });
    if (action === 'reuse') {
      await manager.close(room.id, host.accountId);
      await manager.create(host, { title: '并发', roomKey: KEY });
    }
    release();
    const errors = { rotate: 'wrong-room-key', disable: unavailable.code, reuse: 'room-not-found' };
    await expect(join).rejects.toMatchObject({ code: errors[action] });
    expect((await manager.get(room.id, host.accountId)).members).toHaveLength(1);
  });
});

describe('one active room per account', () => {
  it('blocks creating or joining another room until the current one ends', async () => {
    const { manager } = kit();
    const first = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    expect(await manager.active(host.accountId)).toEqual(first);
    await expect(createHumanRoom(manager, host, { title: '第二间', roomKey: KEY })).rejects.toMatchObject({ code: 'active-room' });
    const second = await createHumanRoom(manager, charlie, { title: '第二间', roomKey: KEY });
    await expect(manager.join(second.id, host, KEY)).rejects.toMatchObject({ code: 'active-room' });
    // 重连自己的房间不受单房间限制影响。
    expect(await manager.join(first.id, host)).toEqual(first);
    await manager.close(first.id, host.accountId);
    expect(await manager.active(host.accountId)).toBeNull();
    expect((await manager.join(second.id, host, KEY)).members).toHaveLength(2);
  });

  it('does not count a finished room as active', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '已结束', roomKey: KEY });
    const stored = (await repository.find(room.id))!;
    await repository.save({ ...stored, status: 'finished', version: stored.version + 1 }, stored.version);
    expect(await manager.active(host.accountId)).toBeNull();
    expect((await createHumanRoom(manager, host, { title: '下一间', roomKey: KEY })).id).not.toBe(room.id);
  });

  it('serializes concurrent joins so only one succeeds', async () => {
    const { manager } = kit();
    const first = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    const second = await createHumanRoom(manager, charlie, { title: '第二间', roomKey: KEY });
    const results = await Promise.allSettled([manager.join(first.id, bob, KEY), manager.join(second.id, bob, KEY)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'active-room' } });
    expect([first.id, second.id]).toContain((await manager.active(bob.accountId))?.id);
  });

  it('returns the most recently joined room when legacy data has several', async () => {
    const { manager, repository, clock } = kit();
    const first = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    const second = await createHumanRoom(manager, charlie, { title: '第二间', roomKey: KEY });
    clock.time = 2000;
    await manager.join(first.id, bob, KEY);
    const stored = (await repository.find(second.id))!;
    await repository.save({
      ...stored,
      members: [...stored.members, { ...bob, seat: null, joinedAt: 3000 }],
      version: stored.version + 1,
      updatedAt: 3000,
    }, stored.version);
    expect((await manager.active(bob.accountId))?.id).toBe(second.id);
  });
});

describe('join credential', () => {
  it('stores only the key digest and never projects it', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    expect(room).not.toHaveProperty('keyHash');
    const stored = (await repository.find(room.id))!;
    expect(stored.keyHash).toBe(`test-hash:${KEY}`);
    expect(stored.keyHash).not.toBe(KEY);
  });

  it('rejects a wrong or malformed key without changing the room', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    for (const wrong of ['Wrong-Key', 'abc', '密码1234']) {
      await expect(manager.join(room.id, bob, wrong)).rejects.toMatchObject({ code: 'wrong-room-key' });
    }
    expect(await manager.get(room.id, host.accountId)).toEqual(room);
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('lets an existing member reconnect without a key', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const joined = await manager.join(room.id, bob, KEY);
    expect(await manager.join(room.id, bob)).toEqual(joined);
  });

  it('still requires the key for a non-member', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await expect(manager.join(room.id, bob)).rejects.toMatchObject({ code: 'wrong-room-key' });
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('reports missing rooms before checking the key', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await expect(manager.join('999999' as RoomId, bob, KEY)).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(manager.join('999999' as RoomId, bob)).rejects.toMatchObject({ code: 'room-not-found' });
    await manager.leave(room.id, host.accountId);
    await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'room-not-found' });
    await expect(manager.join(room.id, bob, KEY)).rejects.toMatchObject({ code: 'room-not-found' });
  });

  it('reveals a ban only after the room key matches', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.ban(room.id, host.accountId, bob.accountId);
    await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    await expect(manager.join(room.id, bob, KEY)).rejects.toMatchObject({ code: 'banned' });
  });

  it('exempts member reconnects from the key and the cooldown', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const joined = await manager.join(room.id, bob, KEY);
    for (let attempt = 0; attempt <= JOIN_FAILURE_LIMIT; attempt += 1) {
      expect(await manager.join(room.id, bob, 'Wrong-Key')).toEqual(joined);
    }
  });

  it('falls back to the key path when membership ends between reconnect reads', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    const stale = (await repository.find(room.id))!;
    await manager.leave(room.id, bob.accountId);
    const find = repository.find;
    let staleOnce = true;
    repository.find = async (id) => {
      if (staleOnce && id === room.id) { staleOnce = false; return stale; }
      return find(id);
    };
    await expect(manager.join(room.id, bob)).rejects.toMatchObject({ code: 'wrong-room-key' });
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
    repository.find = find;
  });

  it('locks the account for 60 seconds after five consecutive wrong keys', async () => {
    const { manager, clock } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    }
    await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({
      code: 'join-cooldown', retryAfterMs: 60_000,
    });
    await expect(manager.join(room.id, bob, KEY)).rejects.toMatchObject({ code: 'join-cooldown' });
    clock.time += 60_000;
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('resets consecutive failures after a successful key check', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    }
    await manager.join(room.id, bob, KEY);
    await manager.leave(room.id, bob.accountId);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    }
    await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'join-cooldown' });
  });

  it('caps a concurrent wrong-key burst at the attempt limit', async () => {
    const repository = createInMemoryRoomRepository();
    const clock = { time: 1000 };
    const hasher = createTestRoomKeyHasher();
    let verifications = 0;
    const keys: RoomKeyHasher = {
      hash: hasher.hash,
      async verify(key, encoded) {
        verifications += 1;
        return hasher.verify(key, encoded);
      },
    };
    const manager = createRoomManager({
      repository, now: () => clock.time, roomId: () => '100001' as RoomId,
      keys, joinThrottle: createInMemoryJoinThrottle(),
      registry: createTestRegistry(), random: createTestRandom(), gameId: createTestGameIds(),
    });
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) => manager.join(room.id, bob, `Wrong-${index}`)),
    );
    expect(verifications).toBeLessThanOrEqual(JOIN_FAILURE_LIMIT);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    clock.time += 60_000;
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('scopes the cooldown to one account and one room', async () => {
    const { manager } = kit();
    const first = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    const second = await createHumanRoom(manager, dave, { title: '第二间', roomKey: KEY });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(manager.join(first.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    }
    await expect(manager.join(first.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'join-cooldown' });
    expect((await manager.join(second.id, bob, KEY)).members).toHaveLength(2);
    expect((await manager.join(first.id, charlie, KEY)).members).toHaveLength(2);
  });

  it('expires consecutive failures after an idle window', async () => {
    const { manager, clock } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    }
    clock.time += 60_000;
    await expect(manager.join(room.id, bob, 'Wrong-Key')).rejects.toMatchObject({ code: 'wrong-room-key' });
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('releases the attempt when key verification fails internally', async () => {
    const repository = createInMemoryRoomRepository();
    const clock = { time: 1000 };
    const hasher = createTestRoomKeyHasher();
    let broken = true;
    const keys: RoomKeyHasher = {
      hash: hasher.hash,
      async verify(key, encoded) {
        if (broken) throw new Error('hash unavailable');
        return hasher.verify(key, encoded);
      },
    };
    const manager = createRoomManager({
      repository, now: () => clock.time, roomId: () => '100001' as RoomId,
      keys, joinThrottle: createInMemoryJoinThrottle(),
      registry: createTestRegistry(), random: createTestRandom(), gameId: createTestGameIds(),
    });
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    for (let attempt = 0; attempt < JOIN_FAILURE_LIMIT + 1; attempt += 1) {
      await expect(manager.join(room.id, bob, KEY)).rejects.toThrow('hash unavailable');
    }
    broken = false;
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('retries generated room codes on collision and rejects out-of-range generators', async () => {
    const { deps } = kit();
    const ids = ['100001', '100001', '100002'];
    let index = 0;
    const manager = createRoomManager({ ...deps, roomId: () => ids[Math.min(index++, ids.length - 1)]! as RoomId });
    const first = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    const second = await createHumanRoom(manager, bob, { title: '第二间', roomKey: KEY });
    expect([first.id, second.id]).toEqual(['100001', '100002']);

    const invalid = createRoomManager({ ...deps, roomId: () => 'room-1' as RoomId });
    await expect(invalid.create(charlie, { title: '第三间', roomKey: KEY })).rejects.toMatchObject({
      code: 'invalid-configuration',
    });
  });
});

describe('seats and authority', () => {
  it('allows self seating and moves while keeping the storyteller unseated', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', seatCount: 2, roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await expect(manager.sit(room.id, host.accountId, 1)).rejects.toMatchObject({ code: 'role-conflict' });
    const seated = await manager.sit(room.id, bob.accountId, 1);
    expect(await manager.sit(room.id, bob.accountId, 1)).toEqual(seated);
    expect((await manager.sit(room.id, bob.accountId, 2)).members[1]?.seat).toBe(2);
    const standing = await manager.stand(room.id, bob.accountId);
    expect(standing.members[1]?.seat).toBeNull();
    expect(await manager.stand(room.id, bob.accountId)).toEqual(standing);
  });

  it('gives a contested seat to one member without blocking later commands', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', seatCount: 2, roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.join(room.id, charlie, KEY);
    const results = await Promise.allSettled([manager.sit(room.id, bob.accountId, 1), manager.sit(room.id, charlie.accountId, 1)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'seat-occupied' } });
    const changed = await manager.assignSeat(room.id, host.accountId, charlie.accountId, 2);
    expect(changed.members.find((member) => member.accountId === charlie.accountId)?.seat).toBe(2);
  });

  it('reserves seat assignment/removal and spectator visibility for the storyteller', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.join(room.id, charlie, KEY);
    await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    await expect(manager.assignSeat(room.id, host.accountId, charlie.accountId, 1)).rejects.toMatchObject({ code: 'forbidden' });
    await manager.assignSeat(room.id, bob.accountId, host.accountId, 1);
    expect((await manager.removeFromSeat(room.id, bob.accountId, host.accountId)).members[0]?.seat).toBeNull();
    await expect(manager.setVisibility(room.id, host.accountId, 'storyteller')).rejects.toMatchObject({ code: 'forbidden' });
    expect((await manager.setVisibility(room.id, bob.accountId, 'storyteller')).spectatorVisibility).toBe('storyteller');
  });

  it('lets a seated player become storyteller by vacating their seat', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.sit(room.id, bob.accountId, 1);
    const transferred = await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    expect(transferred.storyteller).toEqual({ kind: 'human', accountId: bob.accountId });
    expect(transferred.members.find(member => member.accountId === bob.accountId)?.seat).toBeNull();
    const seatedHost = await manager.sit(room.id, host.accountId, 1);
    expect(seatedHost.hostId).toBe(host.accountId);
    expect(seatedHost.storyteller).toEqual({ kind: 'human', accountId: bob.accountId });
    expect(roomViewSchema.safeParse(seatedHost).success).toBe(true);
  });

  it('lets the host reclaim storyteller authority from a member or AI', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    await expect(manager.chooseStoryteller(room.id, bob.accountId, 'human')).rejects.toMatchObject({ code: 'forbidden' });
    const back = await manager.chooseStoryteller(room.id, host.accountId, 'human');
    expect(back.storyteller).toEqual({ kind: 'human', accountId: host.accountId });
    const ai = await manager.chooseStoryteller(room.id, host.accountId, 'ai');
    expect(ai.storyteller).toEqual({ kind: 'ai' });
    expect(ai.members.find(member => member.accountId === host.accountId)?.seat).toBeNull();
    const human = await manager.chooseStoryteller(room.id, host.accountId, 'human');
    expect(human.storyteller).toEqual({ kind: 'human', accountId: host.accountId });
    expect(human.members.find(member => member.accountId === host.accountId)?.seat).toBeNull();
  });

  it.each([0, -1, 1.5, 3, NaN])('rejects invalid seats without changing the snapshot: %j', async (seat) => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', seatCount: 2, roomKey: KEY });
    const before = await manager.join(room.id, bob, KEY);
    await expect(manager.sit(room.id, bob.accountId, seat)).rejects.toMatchObject({ code: 'invalid-seat' });
    expect(await manager.get(room.id, host.accountId)).toEqual(before);
  });

  it('checks membership and authority on every privileged operation', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    for (const action of [
      () => manager.transferHost(room.id, bob.accountId, bob.accountId),
      () => manager.transferStoryteller(room.id, bob.accountId, bob.accountId),
      () => manager.kick(room.id, bob.accountId, host.accountId),
      () => manager.ban(room.id, bob.accountId, host.accountId),
      () => manager.unban(room.id, bob.accountId, charlie.accountId),
    ]) await expect(action()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.sit(room.id, charlie.accountId, 1)).rejects.toMatchObject({ code: 'not-member' });
  });
});

describe('moderation and storage boundaries', () => {
  it('kicks without banning, bans within one room and allows explicit unbanning', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    const other = await createHumanRoom(manager, charlie, { title: '第二间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.kick(room.id, host.accountId, bob.accountId);
    await manager.join(room.id, bob, KEY);
    const banned = await manager.ban(room.id, host.accountId, bob.accountId);
    expect(banned.members).toHaveLength(1);
    expect(banned).not.toHaveProperty('bannedAccountIds');
    await expect(manager.join(room.id, bob, KEY)).rejects.toMatchObject({ code: 'banned' });
    expect((await manager.join(other.id, bob, KEY)).members).toHaveLength(2);
    await manager.unban(room.id, host.accountId, bob.accountId);
    await manager.leave(other.id, bob.accountId);
    expect((await manager.join(room.id, bob, KEY)).members).toHaveLength(2);
  });

  it('cannot remove the host or current storyteller through moderation', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    await manager.join(room.id, bob, KEY);
    await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    await expect(manager.kick(room.id, host.accountId, bob.accountId)).rejects.toMatchObject({ code: 'role-conflict' });
    await expect(manager.ban(room.id, host.accountId, host.accountId)).rejects.toMatchObject({ code: 'role-conflict' });
  });

  it('returns copies and explicit public fields instead of storage aliases', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const stored = (await repository.find(room.id))!;
    stored.members[0]!.seat = 1;
    stored.bannedAccountIds.push(bob.accountId);
    stored.seatIds![0] = 'tampered-storage';
    expect(await manager.get(room.id, host.accountId)).toEqual(room);
    Object.assign(room.members[0]!, { displayName: '篡改', role: 'demon' });
    Object.assign(room.seatIds!, { 0: 'tampered-view' });
    const fresh = await manager.get(room.id, host.accountId);
    expect(fresh.members[0]?.displayName).toBe('房主');
    expect(fresh.members[0]).not.toHaveProperty('role');
    expect(fresh.seatIds?.[0]).toBe('seat-1');
  });

  it('does not expose private fields added to stored rooms or members', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const stored = (await repository.find(room.id))!;
    Object.assign(stored, { internalNote: 'private', version: 1 });
    Object.assign(stored.members[0]!, { role: 'demon' });
    await repository.save(stored, 0);
    const view = await manager.get(room.id, host.accountId);
    expect(view).not.toHaveProperty('internalNote');
    expect(view.members[0]).not.toHaveProperty('role');
    expect(roomViewSchema.parse(view)).toEqual(view);
    expect(listRoomsResponseSchema.safeParse(await manager.list(host.accountId)).success).toBe(true);
  });

  it('captures actor identity before a queued join can be affected by caller mutation', async () => {
    const { manager } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const actor = { ...bob };
    const pending = manager.join(room.id, actor, KEY);
    actor.accountId = charlie.accountId;
    actor.displayName = charlie.displayName;
    const joined = await pending;
    expect(joined.members[1]).toEqual({ ...bob, seat: null, joinedAt: 1000 });
  });

  it('does not overwrite concurrent changes from another manager', async () => {
    const { manager, repository, deps } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const other = createRoomManager(deps);
    const results = await Promise.allSettled([manager.join(room.id, bob, KEY), other.join(room.id, charlie, KEY)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'version-conflict' } });
    expect((await repository.find(room.id))?.members).toHaveLength(2);
  });

  it('treats a room removed by the finished sweep during close as already closed', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const find = repository.find;
    let loads = 0;
    let swept = false;
    repository.find = async (id) => {
      const found = await find(id);
      // 第二次读取后模拟后台清扫抢先删除，close 的 CAS 删除将落空。
      if (++loads === 2) swept = await repository.delete(id, found!.version);
      return found;
    };
    const closed = await manager.close(room.id, host.accountId);
    expect(swept).toBe(true);
    expect(closed).toMatchObject({ status: 'closed', members: [] });
    expect(await repository.find(room.id)).toBeUndefined();
  });

  it('does not publish a mutation on failed persistence and accepts subsequent commands', async () => {
    const { manager, repository } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    const save = repository.save;
    const failure = new Error('storage unavailable');
    repository.save = async () => { throw failure; };
    await expect(manager.join(room.id, bob, KEY)).rejects.toBe(failure);
    repository.save = save;
    expect(await manager.get(room.id, host.accountId)).toEqual(room);
    expect((await manager.join(room.id, bob, KEY)).version).toBe(1);
  });

  it('keeps snapshot times monotonic if the wall clock goes backwards', async () => {
    const { manager, clock } = kit();
    const room = await createHumanRoom(manager, host, { title: '房间', roomKey: KEY });
    clock.time = 500;
    const joined = await manager.join(room.id, bob, KEY);
    expect(joined.updatedAt).toBe(1000);
    expect(roomViewSchema.safeParse(joined).success).toBe(true);
  });

  it('rejects missing rooms and duplicate generated ids without overwriting', async () => {
    const { repository, deps } = kit();
    const manager = createRoomManager({ ...deps, roomId: () => '123456' as RoomId });
    await expect(manager.join('999999' as RoomId, bob, KEY)).rejects.toMatchObject({ code: 'room-not-found' });
    const room = await createHumanRoom(manager, host, { title: '第一间', roomKey: KEY });
    await expect(createHumanRoom(manager, bob, { title: '第二间', roomKey: KEY })).rejects.toMatchObject({ code: 'room-id-conflict' });
    expect((await repository.find(room.id))?.title).toBe('第一间');
  });
});
