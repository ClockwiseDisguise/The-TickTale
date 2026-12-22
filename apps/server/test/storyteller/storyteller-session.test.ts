import { createHumanRoom, setTestPreset, startTestGame } from '../../../../packages/room/test/test-kit.js';
import { describe, expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { createRoomCommandQueue, createRoomManager, createInMemoryRoomRepository, createInMemoryJoinThrottle } from '@ticktale/room';
import type { AccountId, GameId, PendingDecision, RoomId } from '@ticktale/core';
import { createTestRoomKeyHasher } from '../../../../packages/room/test/test-kit.js';

async function setup(decide?: (decision: PendingDecision) => Promise<unknown>) {
  const queue = createRoomCommandQueue();
  const registry = createOfficialRegistry();
  const random = { next: () => 0, int: (min: number) => min, shuffle: <T>(items: readonly T[]) => [...items], pick: <T>(items: readonly T[]) => items[0]! };
  const manager = createRoomManager({ repository: createInMemoryRoomRepository(), queue,
    roomId: () => '100001' as RoomId, now: () => 1000, keys: createTestRoomKeyHasher(),
    joinThrottle: createInMemoryJoinThrottle(), registry, random, gameId: () => 'game' as GameId, decideStoryteller: () => decide });
  const host = 'host' as AccountId;
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp', 'monk', 'soldier'];
  let room = await createHumanRoom(manager, { accountId: host, displayName: '主持' }, { title: '裁决测试', roomKey: 'Night-26', seatCount: roles.length });
  for (let seat = 1; seat <= roles.length; seat++) {
    const id = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId: id, displayName: id }, 'Night-26');
    room = await manager.sit(room.id, id, seat);
  }
  await manager.setScript(room.id, host, { id: 'test', name: 'test', roles: [...roles, 'chef', 'empath', 'slayer', 'virgin'], minPlayers: 7, maxPlayers: 7 });
  for (const [i, role] of roles.entries()) await setTestPreset(manager, room.id, i + 1, role as import('@ticktale/core').RoleId);
  await startTestGame(manager, room.id, host).completed;
  await manager.dispatch(room.id, host, { type: 'enterNight' }).accepted;
  for (const audience of ['minions', 'demon']) {
    await expect.poll(async () => (await manager.getGameSnapshot(room.id, host)).decisions.length).toBe(1);
    const decision = (await manager.getGameSnapshot(room.id, host)).decisions[0]!.decision;
    expect(decision).toMatchObject({ kind: 'storyteller', question: { form: { type: 'recognition', audience } } });
    await manager.answerDecision(room.id, host, decision.id, true);
  }
  const snapshot = (actor: AccountId) => manager.getGameSnapshot(room.id, actor);
  const mode = (actor: AccountId, value: 'human' | 'automated') => manager.setStorytellerMode(room.id, actor, value);
  const answer = (actor: AccountId, decisionId: import('@ticktale/core').DecisionId, value: unknown) => manager.answerDecision(room.id, actor, decisionId, value);
  await expect.poll(async () => (await snapshot(host)).decisions.length).toBe(1);
  expect((await snapshot(host)).decisions[0]!.decision).toMatchObject({ kind: 'storyteller', question: { form: { type: 'bluffs', count: 3 } } });
  return { manager, snapshot, mode, answer, host };
}

describe('storyteller control beside a suspended engine command', () => {
  it('automates only storyteller decisions and leaves player choices pending', async () => {
    const { manager, snapshot, mode, host } = await setup(async decision => {
      const question = decision.question as { form: { roles: { id: string }[] } };
      return question.form.roles.slice(0, 3).map(role => role.id);
    });
    try {
      await mode(host, 'automated');
      await expect.poll(async () => (await snapshot(host)).decisions[0]?.decision.ownerSeat).toBe(4);
      expect((await snapshot('p1' as AccountId)).decisions).toHaveLength(0);
      expect((await snapshot(host)).storytellerControl?.mode).toBe('automated');
      expect((await snapshot('p4' as AccountId)).decisions[0]?.canAnswer).toBe(true);
    } finally { manager.dispose(); }
  });

  it('keeps an invalid automated answer pending for human takeover', async () => {
    const { manager, snapshot, mode, host } = await setup(async () => ['invalid-role']);
    try {
      const id = (await snapshot(host)).decisions[0]!.decision.id;
      await mode(host, 'automated');
      await expect.poll(async () => (await snapshot(host)).storytellerControl?.status).toBe('failed');
      expect((await snapshot(host)).decisions[0]!.decision.id).toBe(id);
      expect((await snapshot(host)).decisions[0]!.canAnswer).toBe(false);
      await expect(mode('p1' as AccountId, 'human')).rejects.toThrow();
      await mode(host, 'human');
      expect((await snapshot(host)).decisions[0]!.canAnswer).toBe(true);
      expect((await snapshot('p1' as AccountId))).not.toHaveProperty('storytellerControl');
    } finally { manager.dispose(); }
  });

  it('ignores a late answer after takeover without blocking the original command', async () => {
    let release!: (answer: unknown) => void;
    const { manager, snapshot, mode, answer, host } = await setup(() => new Promise(resolve => { release = resolve; }));
    try {
      const decision = (await snapshot(host)).decisions[0]!.decision;
      const question = decision.question as { form: { roles: { id: string }[] } };
      const value = question.form.roles.slice(0, 3).map(role => role.id);
      const lateValue = question.form.roles.slice(1, 4).map(role => role.id);
      expect(lateValue).toHaveLength(3);
      await mode(host, 'automated');
      await expect.poll(async () => typeof release).toBe('function');
      await expect(answer(host, decision.id, value)).rejects.toThrow();
      await mode(host, 'human');
      release(lateValue);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect((await snapshot(host)).decisions[0]!.decision.id).toBe(decision.id);
      await answer(host, decision.id, value);
      await expect.poll(async () => (await snapshot(host)).decisions[0]?.decision.ownerSeat).toBe(4);
      const playerDecision = (await snapshot(host)).decisions[0]!.decision;
      await expect(answer(host, decision.id, value)).resolves.toBeUndefined();
      await expect(answer(host, decision.id, lateValue)).rejects.toMatchObject({ code: 'invalid-game' });
      expect((await snapshot(host)).decisions[0]!.decision.id).toBe(playerDecision.id);
    } finally { manager.dispose(); }
  });

  it('rejects automation when no server adapter is configured', async () => {
    const { manager, mode, host } = await setup();
    try { await expect(mode(host, 'automated')).rejects.toThrow(); }
    finally { manager.dispose(); }
  });
});
