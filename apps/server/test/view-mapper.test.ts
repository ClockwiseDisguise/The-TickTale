import { expect, it } from 'vitest';
import type { AccountId, GameId, RoleId, RoomId } from '@ticktale/core';
import { LOG_PAGE_SIZE } from '@ticktale/protocol';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT } from '../../../packages/room/test/test-kit.js';
import { mapChatPage, mapGameSnapshot, mapLogView } from '../src/view-mapper.js';

it('projects a real negative vote settlement to storyteller and player snapshots', async () => {
  const registry = createTestRegistry();
  registry.register({ id: 'poisoner', team: 'minion', hooks: { passive: {
    voteSettlement: async (ctx, draft) => {
      const own = draft.ballots.find(ballot => ballot.voter.seat === ctx.self.seat);
      if (own) own.votes = -1;
      return false;
    },
  } } });
  const manager = createRoomManager({ repository: createInMemoryRoomRepository(),
    roomId: () => '100001' as RoomId, now: () => 1000, keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(), registry, random: createTestRandom(), gameId: createTestGameIds() });
  const host = 'host' as AccountId;
  const player = (seat: number) => `player-${seat}` as AccountId;
  try {
    const room = await manager.create({ accountId: host, displayName: 'Host' }, { title: 'Signed tally', roomKey: 'Night-26', seatCount: 5 });
    await manager.setScript(room.id, host, TEST_SCRIPT);
    for (const [index, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) {
      const seat = index + 1;
      await manager.join(room.id, { accountId: player(seat), displayName: `Player ${seat}` }, 'Night-26');
      await manager.sit(room.id, player(seat), seat);
      await manager.presetRole(room.id, host, seat, role as RoleId);
    }
    await manager.startGame(room.id, host).completed;
    await manager.dispatch(room.id, host, { type: 'enterNight' }).completed;
    await manager.dispatch(room.id, host, { type: 'enterDay' }).completed;
    await manager.dispatch(room.id, host, { type: 'nominations' }).completed;
    await manager.dispatch(room.id, player(1), { type: 'nominate', nominee: 2 }).completed;
    const operation = manager.dispatch(room.id, host, { type: 'startVote' });
    await operation.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(room.id, host)).voting?.order.length).toBe(5);
    const voting = (await manager.getGameSnapshot(room.id, host)).voting!;
    for (const seat of voting.order) {
      await manager.setVote(room.id, player(seat), voting.id, seat === 4, false);
      await manager.advanceVote(room.id, host, voting.id);
    }
    await operation.completed;
    for (const actor of [host, player(1)]) {
      const committed = await manager.getGameSnapshot(room.id, actor);
      expect(committed.view?.dayState.nominations).toEqual([{ nominator: 1, nominee: 2, votes: -1, result: 'rejected' }]);
      const projected = mapGameSnapshot(committed)!;
      expect(projected.nominations).toEqual([{ nominator: 1, nominee: 2, votes: -1, result: 'rejected' }]);
      expect(projected.logHead).toBeGreaterThan(0);
      // 快照不再携带日志；条目通过 session.log 的送达顺序分页拉取。
      expect(projected).not.toHaveProperty('log');
      const log = mapLogView(await manager.getGameLog(room.id, actor, 0, LOG_PAGE_SIZE));
      expect(log.entries).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'voteResult', data: expect.objectContaining({ votes: -1, result: 'rejected' }) })]));
    }
  } finally { manager.dispose(); }
});

it('projects public and direct chat pages without adding private fields', () => {
  const page = {
    gameId: 'game-1' as GameId,
    entries: [
      {
        seq: 1, at: 1000,
        sender: { accountId: 'alice' as AccountId, displayName: 'Alice' },
        recipient: { accountId: 'bob' as AccountId, displayName: 'Bob' },
        body: 'secret',
      },
    ],
    head: 1,
    hasMore: false,
  };
  expect(mapChatPage(page, { channel: 'direct', peerAccountId: 'bob' })).toEqual({
    channel: 'direct', peerAccountId: 'bob', gameId: 'game-1',
    entries: [{
      seq: 1, at: 1000,
      sender: { accountId: 'alice', displayName: 'Alice' },
      recipient: { accountId: 'bob', displayName: 'Bob' },
      body: 'secret',
    }],
    head: 1,
    hasMore: false,
  });
  const publicPage = {
    ...page,
    entries: [{ seq: 1, at: 1000, sender: { accountId: 'alice' as AccountId, displayName: 'Alice' }, body: 'secret' }],
  };
  const publicView = mapChatPage(publicPage, { channel: 'public' });
  expect(publicView).toEqual({
    channel: 'public', gameId: 'game-1',
    entries: [{ seq: 1, at: 1000, sender: { accountId: 'alice', displayName: 'Alice' }, body: 'secret' }],
    head: 1,
    hasMore: false,
  });
  expect(publicView).not.toHaveProperty('peerAccountId');
});
