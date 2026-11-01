import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createLiveGameSession,
  createRoomCommandQueue, createRoomManager,
} from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

const HOST = 'host' as AccountId;
const PLAYER = 'p1' as AccountId;
const ROLES = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const;

async function setup(onDusk = () => {}) {
  const registry = createTestRegistry();
  registry.register({
    id: 'washerwoman', team: 'townsfolk', hooks: {
      onSetup: () => ({ role: 'monk', alignment: 'good' }),
      onDusk: async () => { onDusk(); },
    },
  });
  const queue = createRoomCommandQueue();
  const random = createTestRandom();
  const manager = createRoomManager({
    repository: createInMemoryRoomRepository(), queue, registry, random,
    roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => 1000,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
  });
  let room = await manager.create({ accountId: HOST, displayName: '主持' }, {
    title: '实时会话', roomKey: 'Night-26', seatCount: 5,
  });
  for (let seat = 1; seat <= 5; seat++) {
    const accountId = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
    room = await manager.sit(room.id, accountId, seat);
  }
  const session = createLiveGameSession({
    room, queue, registry, random, gameId: 'live-game' as GameId, now: () => 1000, onChange() {},
  });
  session.start(HOST, ROLES.map((role, index) => ({ seat: index + 1, role })));
  await expect.poll(() => session.busy).toBe(false);
  expect(session.lifecycle).toBe('running');
  return session;
}

describe('live game adapter on the main engine', () => {
  it('keeps dealt identity overrides after engine checkpoints', async () => {
    const session = await setup();
    try {
      expect(session.snapshot(PLAYER).view).toMatchObject({
        kind: 'player', self: { identity: { role: 'monk', alignment: 'good' } },
      });
      session.command(HOST, { type: 'enterDay' });
      await expect.poll(() => session.busy).toBe(false);
      expect(session.snapshot(PLAYER).view).toMatchObject({
        kind: 'player', self: { identity: { role: 'monk', alignment: 'good' } },
      });
      expect(session.snapshot(HOST).view).toMatchObject({
        kind: 'storyteller', players: expect.arrayContaining([
          expect.objectContaining({ seat: 1, role: 'washerwoman' }),
        ]),
      });
    } finally { session.dispose(); }
  });

  it('runs day-end hooks once between separate execution and the next night', async () => {
    let duskCount = 0;
    const session = await setup(() => { duskCount++; });
    try {
      session.command(HOST, { type: 'enterDay' });
      await expect.poll(() => session.busy).toBe(false);
      session.command(HOST, { type: 'nominations' });
      session.command(HOST, { type: 'endNominations' });
      session.command(HOST, { type: 'execute' });
      await expect.poll(() => session.busy).toBe(false);
      expect(session.snapshot(HOST).executionResolved).toBe(true);
      expect(duskCount).toBe(0);
      session.command(HOST, { type: 'enterNight' });
      await expect.poll(() => session.busy).toBe(false);
      expect(session.snapshot(HOST)).toMatchObject({ lifecycle: 'running', view: { phase: 'night' } });
      expect(session.snapshot(HOST).error).toBeUndefined();
      expect(duskCount).toBe(1);
    } finally { session.dispose(); }
  });
});
