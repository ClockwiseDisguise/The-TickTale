import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createInMemoryRoomHistory } from '@ticktale/persistence';
import { createInMemoryJoinThrottle, createRoomManager } from '@ticktale/room';
import { expect, it } from 'vitest';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from '../../../../packages/room/test/test-kit.js';
import { createInvitationRoomRepository } from '../../src/application/friends/invitation-room-repository.js';
import { createRoomHistoryRecorder } from '../../src/application/records/room-history.js';
import { consoleLogger } from '../../src/infrastructure/logger.js';

it('同一毫秒复用房号不串局，过期的解散请求也不会删除新房间', async () => {
  const store = createInMemoryRoomHistory();
  // 首次写入未结束时，大厅仍可关闭和复用同一个房号。
  let resume!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  const save = store.save;
  store.save = async (row, ids) => { await blocked; await save(row, ids); };
  const history = createRoomHistoryRecorder(store, () => 1000, consoleLogger);
  const repository = createInvitationRoomRepository(history);
  const roomId = '123456' as RoomId;
  const manager = createRoomManager({
    repository, registry: createTestRegistry(), joinThrottle: createInMemoryJoinThrottle(),
    random: createTestRandom(), keys: createTestRoomKeyHasher(), roomId: () => roomId, gameId: createTestGameIds(), now: () => 1000,
  });
  const owner = { accountId: 'owner' as AccountId, displayName: '甲' };
  try {
    await manager.create(owner, { title: '第一桌' });
    const generation = (await repository.find(roomId))!.instanceId;
    const instance = (await manager.administration.listAll()).rooms[0]!.instanceId;
    history.dealt(roomId, generation, 'first' as GameId, '甲');
    await manager.administration.forceClose(roomId, instance);
    await manager.create(owner, { title: '第二桌' });
    history.dealt(roomId, generation, 'late' as GameId, '甲');
    await expect(manager.administration.forceClose(roomId, instance)).rejects.toMatchObject({ code: 'room-not-found' });
    expect(await manager.administration.listAll()).toMatchObject({ rooms: [{ title: '第二桌', gameIds: [] }] });
    resume();
    await history.dispose();
    expect(await history.list({ status: 'closed' })).toMatchObject({ rooms: [{ title: '第一桌', gameIds: ['first'] }] });
    expect(await history.list({ status: 'interrupted' })).toMatchObject({ rooms: [{ title: '第二桌', gameIds: [], closedAt: null }] });
  } finally { manager.dispose(); }
});
