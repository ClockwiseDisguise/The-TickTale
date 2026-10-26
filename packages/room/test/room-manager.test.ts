import type { AccountId, RoomId } from '@ticktale/core';
import { listRoomsResponseSchema, roomViewSchema } from '@ticktale/protocol';
import { describe, expect, it } from 'vitest';
import { createInMemoryRoomRepository, createRoomManager } from '../src/index.js';

const host = { accountId: 'host' as AccountId, displayName: '房主' };
const bob = { accountId: 'bob' as AccountId, displayName: '鲍勃' };
const charlie = { accountId: 'charlie' as AccountId, displayName: '查理' };

function kit() {
  const repository = createInMemoryRoomRepository();
  const clock = { time: 1000 };
  let nextId = 0;
  const deps = { repository, now: () => clock.time, roomId: () => `room-${++nextId}` as RoomId };
  return { repository, clock, deps, manager: createRoomManager(deps) };
}

describe('room lobby', () => {
  it('creates a lobby with the host also acting as an unseated storyteller', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: ' 今晚的钟楼 ' });
    expect(room).toEqual({
      id: 'room-1', title: '今晚的钟楼', status: 'lobby', hostId: 'host', storytellerId: 'host',
      seatCount: 15, memberLimit: 32, spectatorVisibility: 'public', createdAt: 1000, updatedAt: 1000, version: 0,
      members: [{ ...host, seat: null, joinedAt: 1000 }],
    });
    expect(roomViewSchema.parse(room)).toEqual(room);
  });

  it.each([
    { title: '  ' }, { title: 'x\n' }, { title: '铃'.repeat(65) },
    { title: '房间', seatCount: 0 }, { title: '房间', seatCount: 21 },
    { title: '房间', memberLimit: 1 }, { title: '房间', memberLimit: 65 },
  ])('rejects invalid creation before persisting: %j', async (input) => {
    const { manager, repository } = kit();
    await expect(manager.create(host, input)).rejects.toMatchObject({ code: 'invalid-room' });
    expect(await repository.list()).toEqual([]);
  });

  it('joins as a spectator, reads only as a member and preserves idempotent joins', async () => {
    const { manager, clock } = kit();
    const room = await manager.create(host, { title: '房间' });
    await expect(manager.get(room.id, bob.accountId)).rejects.toMatchObject({ code: 'not-member' });
    clock.time = 2000;
    const joined = await manager.join(room.id, bob);
    expect(joined.members[1]).toEqual({ ...bob, seat: null, joinedAt: 2000 });
    expect(joined.version).toBe(1);
    expect(await manager.join(room.id, bob)).toEqual(joined);
    expect(await manager.get(room.id, bob.accountId)).toEqual(joined);
  });

  it('does not exceed capacity when two members join concurrently', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间', memberLimit: 2 });
    const results = await Promise.allSettled([manager.join(room.id, bob), manager.join(room.id, charlie)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'room-full' } });
    expect((await manager.get(room.id, host.accountId)).members).toHaveLength(2);
  });

  it('lists bounded public summaries while excluding closed rooms and rooms that banned the viewer', async () => {
    const { manager } = kit();
    const first = await manager.create(host, { title: '第一间' });
    const second = await manager.create(host, { title: '第二间' });
    await manager.ban(first.id, host.accountId, bob.accountId);
    const summaries = await manager.list(bob.accountId);
    expect(summaries).toEqual([{ id: second.id, title: '第二间', memberCount: 1, memberLimit: 32, occupiedSeats: 0, seatCount: 15, createdAt: 1000 }]);
    expect(listRoomsResponseSchema.parse(summaries)).toEqual(summaries);
    expect(await manager.list(host.accountId, { offset: 1, limit: 1 })).toEqual(summaries);
    await manager.close(second.id, host.accountId);
    expect(await manager.list(bob.accountId)).toEqual([]);
  });

  it('requires transfer before a host or storyteller leaves a populated room', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间' });
    await manager.join(room.id, bob);
    await manager.join(room.id, charlie);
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
    const room = await manager.create(host, { title: '房间' });
    const closed = await manager.leave(room.id, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [] });
    expect(roomViewSchema.safeParse(closed).success).toBe(true);
    await expect(manager.join(room.id, bob)).rejects.toMatchObject({ code: 'room-closed' });
    await expect(manager.get(room.id, host.accountId)).rejects.toMatchObject({ code: 'room-closed' });
  });

  it('only permits the host to close and clears the whole lobby', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间' });
    await manager.join(room.id, bob);
    await expect(manager.close(room.id, bob.accountId)).rejects.toMatchObject({ code: 'forbidden' });
    const closed = await manager.close(room.id, host.accountId);
    expect(closed).toMatchObject({ status: 'closed', members: [] });
    expect(await manager.list(host.accountId)).toEqual([]);
  });
});

describe('seats and authority', () => {
  it('allows self seating and moves while keeping the storyteller unseated', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间', seatCount: 2 });
    await manager.join(room.id, bob);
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
    const room = await manager.create(host, { title: '房间', seatCount: 2 });
    await manager.join(room.id, bob);
    await manager.join(room.id, charlie);
    const results = await Promise.allSettled([manager.sit(room.id, bob.accountId, 1), manager.sit(room.id, charlie.accountId, 1)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'seat-occupied' } });
    const changed = await manager.assignSeat(room.id, host.accountId, charlie.accountId, 2);
    expect(changed.members.find((member) => member.accountId === charlie.accountId)?.seat).toBe(2);
  });

  it('reserves seat assignment/removal and spectator visibility for the storyteller', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间' });
    await manager.join(room.id, bob);
    await manager.join(room.id, charlie);
    await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    await expect(manager.assignSeat(room.id, host.accountId, charlie.accountId, 1)).rejects.toMatchObject({ code: 'forbidden' });
    await manager.assignSeat(room.id, bob.accountId, host.accountId, 1);
    expect((await manager.removeFromSeat(room.id, bob.accountId, host.accountId)).members[0]?.seat).toBeNull();
    await expect(manager.setVisibility(room.id, host.accountId, 'storyteller')).rejects.toMatchObject({ code: 'forbidden' });
    expect((await manager.setVisibility(room.id, bob.accountId, 'storyteller')).spectatorVisibility).toBe('storyteller');
  });

  it('requires the recipient of storyteller authority to leave their seat first', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间' });
    await manager.join(room.id, bob);
    await manager.sit(room.id, bob.accountId, 1);
    await expect(manager.transferStoryteller(room.id, host.accountId, bob.accountId)).rejects.toMatchObject({ code: 'role-conflict' });
    await manager.stand(room.id, bob.accountId);
    await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    const seatedHost = await manager.sit(room.id, host.accountId, 1);
    expect(seatedHost.hostId).toBe(host.accountId);
    expect(seatedHost.storytellerId).toBe(bob.accountId);
    expect(roomViewSchema.safeParse(seatedHost).success).toBe(true);
  });

  it.each([0, -1, 1.5, 3, NaN])('rejects invalid seats without changing the snapshot: %j', async (seat) => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间', seatCount: 2 });
    const before = await manager.join(room.id, bob);
    await expect(manager.sit(room.id, bob.accountId, seat)).rejects.toMatchObject({ code: 'invalid-seat' });
    expect(await manager.get(room.id, host.accountId)).toEqual(before);
  });

  it('checks membership and authority on every privileged operation', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间' });
    await manager.join(room.id, bob);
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
    const room = await manager.create(host, { title: '第一间' });
    const other = await manager.create(host, { title: '第二间' });
    await manager.join(room.id, bob);
    await manager.kick(room.id, host.accountId, bob.accountId);
    await manager.join(room.id, bob);
    const banned = await manager.ban(room.id, host.accountId, bob.accountId);
    expect(banned.members).toHaveLength(1);
    expect(banned).not.toHaveProperty('bannedAccountIds');
    await expect(manager.join(room.id, bob)).rejects.toMatchObject({ code: 'banned' });
    expect((await manager.join(other.id, bob)).members).toHaveLength(2);
    await manager.unban(room.id, host.accountId, bob.accountId);
    expect((await manager.join(room.id, bob)).members).toHaveLength(2);
  });

  it('cannot remove the host or current storyteller through moderation', async () => {
    const { manager } = kit();
    const room = await manager.create(host, { title: '房间' });
    await manager.join(room.id, bob);
    await manager.transferStoryteller(room.id, host.accountId, bob.accountId);
    await expect(manager.kick(room.id, host.accountId, bob.accountId)).rejects.toMatchObject({ code: 'role-conflict' });
    await expect(manager.ban(room.id, host.accountId, host.accountId)).rejects.toMatchObject({ code: 'role-conflict' });
  });

  it('returns copies and explicit public fields instead of storage aliases', async () => {
    const { manager, repository } = kit();
    const room = await manager.create(host, { title: '房间' });
    const stored = (await repository.find(room.id))!;
    stored.members[0]!.seat = 1;
    stored.bannedAccountIds.push(bob.accountId);
    expect(await manager.get(room.id, host.accountId)).toEqual(room);
    Object.assign(room.members[0]!, { displayName: '篡改', role: 'demon' });
    const fresh = await manager.get(room.id, host.accountId);
    expect(fresh.members[0]?.displayName).toBe('房主');
    expect(fresh.members[0]).not.toHaveProperty('role');
  });

  it('does not expose private fields added to stored rooms or members', async () => {
    const { manager, repository } = kit();
    const room = await manager.create(host, { title: '房间' });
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
    const room = await manager.create(host, { title: '房间' });
    const actor = { ...bob };
    const pending = manager.join(room.id, actor);
    actor.accountId = charlie.accountId;
    actor.displayName = charlie.displayName;
    const joined = await pending;
    expect(joined.members[1]).toEqual({ ...bob, seat: null, joinedAt: 1000 });
  });

  it('does not overwrite concurrent changes from another manager', async () => {
    const { manager, repository, deps } = kit();
    const room = await manager.create(host, { title: '房间' });
    const other = createRoomManager(deps);
    const results = await Promise.allSettled([manager.join(room.id, bob), other.join(room.id, charlie)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'version-conflict' } });
    expect((await repository.find(room.id))?.members).toHaveLength(2);
  });

  it('does not publish a mutation on failed persistence and accepts subsequent commands', async () => {
    const { manager, repository } = kit();
    const room = await manager.create(host, { title: '房间' });
    const save = repository.save;
    const failure = new Error('storage unavailable');
    repository.save = async () => { throw failure; };
    await expect(manager.join(room.id, bob)).rejects.toBe(failure);
    repository.save = save;
    expect(await manager.get(room.id, host.accountId)).toEqual(room);
    expect((await manager.join(room.id, bob)).version).toBe(1);
  });

  it('keeps snapshot times monotonic if the wall clock goes backwards', async () => {
    const { manager, clock } = kit();
    const room = await manager.create(host, { title: '房间' });
    clock.time = 500;
    const joined = await manager.join(room.id, bob);
    expect(joined.updatedAt).toBe(1000);
    expect(roomViewSchema.safeParse(joined).success).toBe(true);
  });

  it('rejects missing rooms and duplicate generated ids without overwriting', async () => {
    const { repository, deps } = kit();
    const manager = createRoomManager({ ...deps, roomId: () => 'same-room' as RoomId });
    await expect(manager.join('missing' as RoomId, bob)).rejects.toMatchObject({ code: 'room-not-found' });
    const room = await manager.create(host, { title: '第一间' });
    await expect(manager.create(bob, { title: '第二间' })).rejects.toMatchObject({ code: 'room-id-conflict' });
    expect((await repository.find(room.id))?.title).toBe('第一间');
  });
});
