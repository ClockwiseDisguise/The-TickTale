import { createHumanRoom, setTestPreset, startTestGame } from './test-kit.js';
import { nominateInRoomForTest, reviewDeclarationInRoomForTest } from './day-test-helpers.js';
import type { AccountId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository,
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
  let now = 1000;
  const manager = createRoomManager({
    repository: createInMemoryRoomRepository(), queue, registry, random,
    roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => now,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
  });
  let room = await createHumanRoom(manager, { accountId: HOST, displayName: '主持' }, {
    title: '实时会话', roomKey: 'Night-26', seatCount: 5,
  });
  for (let seat = 1; seat <= 5; seat++) {
    const accountId = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
    room = await manager.sit(room.id, accountId, seat);
  }
  await manager.setScript(room.id, HOST, { id: 'custom', name: 'Custom', roles: [...ROLES], minPlayers: 5, maxPlayers: 5 });
  for (const [index, role] of ROLES.entries()) await setTestPreset(manager, room.id, index + 1, role);
  await startTestGame(manager, room.id, HOST).completed;
  async function reviewAndReveal(actor: number) {
    await reviewDeclarationInRoomForTest(manager, room.id, HOST);
    const presentation = async () => (await manager.getGameSnapshot(room.id, HOST)).declarationPresentation;
    await expect.poll(presentation).toMatchObject({ actor, stage: 'revealing' });
    now = (await presentation())!.revealAt;
    manager.tick();
    await expect.poll(presentation).toMatchObject({ actor, stage: 'revealed' });
  }
  return { manager, roomId: room.id, reviewAndReveal };
}

describe('manager-owned game runtime', () => {
  it('keeps dealt identity overrides after engine checkpoints', async () => {
    const { manager, roomId } = await setup();
    try {
      expect((await manager.getGameSnapshot(roomId, PLAYER)).view).toMatchObject({
        kind: 'player', self: { identity: { role: 'monk', alignment: 'good' } },
      });
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      expect((await manager.getGameSnapshot(roomId, PLAYER)).view).toMatchObject({
        kind: 'player', self: { identity: { role: 'monk', alignment: 'good' } },
      });
      expect((await manager.getGameSnapshot(roomId, HOST)).view).toMatchObject({
        kind: 'storyteller', players: expect.arrayContaining([
          expect.objectContaining({ seat: 1, role: 'washerwoman' }),
        ]),
      });
    } finally { manager.dispose(); }
  });

  it('runs day-end hooks once between separate execution and the next night', async () => {
    let duskCount = 0;
    const { manager, roomId } = await setup(() => { duskCount++; });
    try {
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'nominations' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'endNominations' }).completed;
      await manager.dispatch(roomId, HOST, { type: 'execute' }).completed;
      expect((await manager.getGameSnapshot(roomId, HOST)).executionResolved).toBe(true);
      expect(duskCount).toBe(0);
      await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
      expect((await manager.getGameSnapshot(roomId, HOST))).toMatchObject({ lifecycle: 'running', view: { phase: 'night' } });
      expect((await manager.getGameSnapshot(roomId, HOST)).error).toBeUndefined();
      expect(duskCount).toBe(1);
    } finally { manager.dispose(); }
  });
});

it('serializes authenticated duplicate declarations inside the original room ballot writer', async () => {
  const { manager, roomId, reviewAndReveal } = await setup();
  try {
    await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
    await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
    await manager.dispatch(roomId, HOST, { type: 'nominations' }).completed;
    await nominateInRoomForTest(manager, roomId, HOST, PLAYER, 2);
    const ballot = manager.dispatch(roomId, HOST, { type: 'startVote' });
    await ballot.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(roomId, HOST)).voting?.order.length).toBe(5);
    const claim = { type: 'publicClaim' as const, claim: { type: 'slayer' as const, target: 5, intentId: 'same-intent' } };
    const shot = manager.dispatch(roomId, PLAYER, claim);
    await shot.accepted;
    const duplicate = manager.dispatch(roomId, PLAYER, claim);
    await duplicate.accepted;
    await expect(manager.dispatch(roomId, 'p2' as AccountId, { type: 'publicClaim', claim: { ...claim.claim, intentId: 'other' } }).completed).rejects.toThrow();
    await expect(manager.dispatch(roomId, HOST, { type: 'forceEnd', winner: 'good', reason: 'busy' }).completed).rejects.toThrow();
    await reviewAndReveal(1);
    await shot.completed; await duplicate.completed;
    expect((await manager.getGameSnapshot(roomId, PLAYER)).declarationResult)
      .toMatchObject({ actor: 1, intentId: 'same-intent', text: '没有发生任何事' });
    const voting = (await manager.getGameSnapshot(roomId, HOST)).voting!;
    for (let i = 0; i < 5; i++) await manager.advanceVote(roomId, HOST, voting.id);
    await ballot.completed;
    const head = (await manager.getGameSnapshot(roomId, PLAYER)).journalHead;
    await manager.dispatch(roomId, PLAYER, claim).completed;
    // 结票后已换阶段。重复提交沿用个人回执，不重新发布上一阶段的结果。
    expect(await manager.getGameSnapshot(roomId, PLAYER)).toMatchObject({
      journalHead: head, completedDeclarationIntents: ['same-intent'],
    });
    expect((await manager.getGameSnapshot(roomId, PLAYER)).declarationResult).toBeUndefined();
  } finally { manager.dispose(); }
});

it('reconciles an older completed declaration to its owner after reconnect and a newer actor result', async () => {
  const { manager, roomId, reviewAndReveal } = await setup();
  try {
    await manager.dispatch(roomId, HOST, { type: 'enterNight' }).completed;
    await manager.dispatch(roomId, HOST, { type: 'enterDay' }).completed;
    const claim = { type: 'publicClaim' as const, claim: { type: 'slayer' as const, target: 5, intentId: 'missed-result' } };
    for (const actor of [PLAYER, 'p2' as AccountId]) {
      const work = manager.dispatch(roomId, actor, claim); await work.accepted;
      // The first actor receives no snapshots while the ceremony completes.
      await reviewAndReveal(actor === PLAYER ? 1 : 2);
      await work.completed;
    }
    await manager.join(roomId, { accountId: PLAYER, displayName: 'p1' }, 'Night-26');
    const restored = await manager.getGameSnapshot(roomId, PLAYER);
    expect(restored.declarationResult).toMatchObject({ actor: 2, intentId: 'missed-result' });
    expect(restored.completedDeclarationIntents).toEqual(['missed-result']);
    expect((await manager.getGameSnapshot(roomId, 'p3' as AccountId)).completedDeclarationIntents).toEqual([]);
    const head = restored.journalHead;
    await manager.dispatch(roomId, PLAYER, claim).completed;
    expect((await manager.getGameSnapshot(roomId, PLAYER)).journalHead).toBe(head);
    expect(await manager.pendingDecisions(roomId, HOST)).toEqual([]);
  } finally { manager.dispose(); }
});
