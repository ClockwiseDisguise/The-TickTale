import { describe, expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { createLiveGameSession, createRoomCommandQueue, createRoomManager, createInMemoryRoomRepository, createInMemoryJoinThrottle } from '@ticktale/room';
import type { AccountId, GameId, PendingDecision, RoomId } from '@ticktale/core';
import { createTestRoomKeyHasher } from '../../../packages/room/test/test-kit.js';

async function setup(decide?: (decision: PendingDecision) => Promise<unknown>) {
  const queue = createRoomCommandQueue();
  const registry = createOfficialRegistry();
  const random = { next: () => 0, int: (min: number) => min, shuffle: <T>(items: readonly T[]) => [...items], pick: <T>(items: readonly T[]) => items[0]! };
  const manager = createRoomManager({ repository: createInMemoryRoomRepository(), queue,
    roomId: () => '100001' as RoomId, now: () => 1000, keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(), registry, random, gameId: () => 'game' as GameId });
  const host = 'host' as AccountId;
  let room = await manager.create({ accountId: host, displayName: '主持' }, { title: '裁决测试', roomKey: 'Night-26', seatCount: 5 });
  for (let seat = 1; seat <= 5; seat++) {
    const id = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId: id, displayName: id }, 'Night-26');
    room = await manager.sit(room.id, id, seat);
  }
  const session = createLiveGameSession({ room, queue, registry, gameId: 'game' as GameId,
    random, now: () => 1000, onChange() {}, decideStoryteller: decide });
  session.start(host, ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })));
  await expect.poll(() => session.snapshot(host).decisions.length).toBe(1);
  return { session, host };
}

describe('storyteller control beside a suspended engine command', () => {
  it('automates only storyteller decisions and leaves player choices pending', async () => {
    const { session, host } = await setup(async decision => {
      const question = decision.question as { form: { roles: { id: string }[] } };
      return question.form.roles.slice(0, 3).map(role => role.id);
    });
    try {
      session.setStorytellerMode(host, 'automated');
      await expect.poll(() => session.snapshot(host).decisions[0]?.decision.ownerSeat).toBe(4);
      expect(session.snapshot('p1' as AccountId).decisions).toHaveLength(0);
      expect(session.snapshot(host).storytellerControl?.mode).toBe('automated');
      expect(session.snapshot('p4' as AccountId).decisions[0]?.canAnswer).toBe(true);
    } finally { session.dispose(); }
  });

  it('keeps an invalid automated answer pending for human takeover', async () => {
    const { session, host } = await setup(async () => ['invalid-role']);
    try {
      const id = session.snapshot(host).decisions[0]!.decision.id;
      session.setStorytellerMode(host, 'automated');
      await expect.poll(() => session.snapshot(host).storytellerControl?.status).toBe('failed');
      expect(session.snapshot(host).decisions[0]!.decision.id).toBe(id);
      expect(session.snapshot(host).decisions[0]!.canAnswer).toBe(false);
      expect(() => session.setStorytellerMode('p1' as AccountId, 'human')).toThrow();
      session.setStorytellerMode(host, 'human');
      expect(session.snapshot(host).decisions[0]!.canAnswer).toBe(true);
      expect(session.snapshot('p1' as AccountId)).not.toHaveProperty('storytellerControl');
    } finally { session.dispose(); }
  });

  it('ignores a late answer after takeover without blocking the original command', async () => {
    let release!: (answer: unknown) => void;
    const { session, host } = await setup(() => new Promise(resolve => { release = resolve; }));
    try {
      const decision = session.snapshot(host).decisions[0]!.decision;
      const question = decision.question as { form: { roles: { id: string }[] } };
      const answer = question.form.roles.slice(0, 3).map(role => role.id);
      session.setStorytellerMode(host, 'automated');
      await expect.poll(() => typeof release).toBe('function');
      expect(() => session.answer(host, decision.id, answer)).toThrow();
      session.setStorytellerMode(host, 'human');
      release(answer);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(session.snapshot(host).decisions[0]!.decision.id).toBe(decision.id);
      session.answer(host, decision.id, answer);
      await expect.poll(() => session.snapshot(host).decisions[0]?.decision.ownerSeat).toBe(4);
      expect(() => session.answer(host, decision.id, answer)).toThrow();
    } finally { session.dispose(); }
  });

  it('rejects automation when no server adapter is configured', async () => {
    const { session, host } = await setup();
    try { expect(() => session.setStorytellerMode(host, 'automated')).toThrow(); }
    finally { session.dispose(); }
  });
});
