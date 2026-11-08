import type { AccountId, RoleId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

const ROOM_KEY = 'Night-26';

async function fixture() {
  const source = createInMemoryRoomRepository();
  const manager = createRoomManager({
    repository: source,
    now: () => 1000,
    roomId: () => '100001' as RoomId,
    keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(),
    random: createTestRandom(),
    gameId: createTestGameIds(),
  });
  const view = await manager.create(
    { accountId: 'host' as AccountId, displayName: '房主' },
    { title: '房间', roomKey: ROOM_KEY },
  );
  return (await source.find(view.id))!;
}

describe('in-memory room repository', () => {
  it('copies insert, save and list snapshots at the storage boundary', async () => {
    const repository = createInMemoryRoomRepository();
    const room = await fixture();
    expect(await repository.insert(room)).toBe(true);
    room.bannedAccountIds.push('bob' as AccountId);
    expect((await repository.find(room.id))?.bannedAccountIds).toEqual([]);

    room.version = 1;
    expect(await repository.save(room, 0)).toBe(true);
    room.bannedAccountIds.push('charlie' as AccountId);
    const listed = await repository.list();
    expect(listed[0]?.bannedAccountIds).toEqual(['bob']);
    listed[0]!.members[0]!.seat = 1;
    expect((await repository.find(room.id))?.members[0]?.seat).toBeNull();
  });

  it('rejects duplicates, missing records and stale versions without replacing state', async () => {
    const repository = createInMemoryRoomRepository();
    const room = await fixture();
    const next = { ...room, version: 1 };
    expect(await repository.save(next, 0)).toBe(false);
    expect(await repository.insert(room)).toBe(true);
    expect(await repository.insert({ ...room, title: '覆盖' })).toBe(false);
    expect(await repository.save(next, 0)).toBe(true);
    expect(await repository.save({ ...next, title: '过期' }, 0)).toBe(false);
    expect(await repository.find(room.id)).toEqual(next);
  });

  it('rejects invalid version transitions before changing storage', async () => {
    const repository = createInMemoryRoomRepository();
    const room = await fixture();
    await expect(repository.insert({ ...room, version: 1 })).rejects.toMatchObject({ code: 'invalid-configuration' });
    expect(await repository.list()).toEqual([]);
    await repository.insert(room);
    for (const version of [0, 2, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(repository.save({ ...room, version }, 0)).rejects.toMatchObject({ code: 'invalid-configuration' });
    }
    expect(await repository.find(room.id)).toEqual(room);
  });

  it('deletes only the record whose version matches and never resurrects it', async () => {
    const repository = createInMemoryRoomRepository();
    const room = await fixture();
    await repository.insert(room);

    expect(await repository.delete(room.id, room.version + 1)).toBe(false);
    expect(await repository.find(room.id)).toEqual(room);
    expect(await repository.delete(room.id, room.version)).toBe(true);
    expect(await repository.find(room.id)).toBeUndefined();
    expect(await repository.list()).toEqual([]);
    expect(await repository.delete(room.id, room.version)).toBe(false);
    expect(await repository.save({ ...room, version: room.version + 1, title: '复活' }, room.version)).toBe(false);
  });

  it('rejects invalid delete versions before changing storage', async () => {
    const repository = createInMemoryRoomRepository();
    const room = await fixture();
    await repository.insert(room);
    for (const version of [-1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(repository.delete(room.id, version)).rejects.toMatchObject({ code: 'invalid-configuration' });
    }
    expect(await repository.find(room.id)).toEqual(room);
  });

  it('deep-copies role preset choices at the storage boundary', async () => {
    const repository = createInMemoryRoomRepository();
    const room = await fixture();
    room.rolePresets = [{ seat: 1, role: 'drunk' as RoleId, choices: { disguise: 'monk' as RoleId } }];
    await repository.insert(room);

    (room.rolePresets[0]!.choices as Record<string, RoleId>).disguise = 'investigator' as RoleId;
    expect((await repository.find(room.id))?.rolePresets[0]?.choices).toEqual({ disguise: 'monk' });
  });
});
