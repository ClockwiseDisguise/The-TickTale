import { describe, expect, it } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

async function setup() {
  const registry = createTestRegistry();
  registry.register({ id: 'baron', team: 'minion', hooks: {}, setup: { outsiderDelta: 2 } });
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), random: createTestRandom(),
    roomId: () => '100001' as RoomId, gameId: createTestGameIds(), now: () => 1000,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle() });
  const host = 'host' as AccountId;
  const room = await manager.create({ accountId: host, displayName: '主持' }, { title: '准备同步', roomKey: 'Night-26', seatCount: 5 });
  for (let seat = 1; seat <= 5; seat++) {
    const accountId = `p${seat}` as AccountId;
    await manager.join(room.id, { accountId, displayName: accountId }, 'Night-26');
    await manager.sit(room.id, accountId, seat);
  }
  await manager.setScript(room.id, host, { id: 'test', name: '测试', roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15 });
  return { manager, host, id: room.id };
}

describe('preparation contract used by the original UI', () => {
  it('reports full-table targets for partial presets and offers only unused roles within their category quota', async () => {
    const { manager, host, id } = await setup();
    try {
      await manager.presetRole(id, host, 1, 'washerwoman');
      await manager.presetRole(id, host, 2, 'librarian');
      await manager.presetRole(id, host, 3, 'investigator');
      const config = await manager.getConfiguration(id, host);
      expect(config.distribution).toMatchObject({ current: { townsfolk: 3, outsider: 0, minion: 0, demon: 0 }, target: { townsfolk: 3, outsider: 0, minion: 1, demon: 1 } });
      expect(config.presetCandidates.find(item => item.seat === 4)?.roles).toEqual(['poisoner', 'imp', 'baron']);
      expect(config.presetCandidates.find(item => item.seat === 1)?.roles).toContain('monk');
      expect(config.presetCandidates.find(item => item.seat === 1)?.roles).not.toContain('librarian');
      await manager.presetRole(id, host, 4, 'baron');
      const changed = await manager.getConfiguration(id, host);
      expect(changed.distribution?.target).toEqual({ townsfolk: 1, outsider: 2, minion: 1, demon: 1 });
      expect(changed.presetCandidates.find(item => item.seat === 1)?.roles).toContain('butler');
      const publicSetup = await manager.getSetup(id, 'p1' as AccountId);
      expect(publicSetup).not.toHaveProperty('distribution');
      expect(publicSetup).not.toHaveProperty('presetCandidates');
    } finally { manager.dispose(); }
  });

  it('explains a bad composition and refuses the same setup at distribution', async () => {
    const { manager, host, id } = await setup();
    try {
      for (const [i, role] of ['washerwoman', 'librarian', 'investigator', 'monk', 'imp'].entries()) await manager.presetRole(id, host, i + 1, role);
      const config = await manager.getConfiguration(id, host);
      expect(config.setupIssues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'team-count-mismatch', team: 'minion', expected: 1, actual: 0 })]));
      expect(config.readiness.canStart).toBe(false);
      await expect(manager.startGame(id, host).completed).rejects.toThrow();
    } finally { manager.dispose(); }
  });

  it('saves times for every viewer, applies them to the real day clock and enforces timing permissions', async () => {
    const { manager, host, id } = await setup();
    try {
      await manager.setTime(id, host, 'chat', 90);
      await manager.setTime(id, host, 'nomination', 20);
      await manager.setTime(id, host, 'debate', 25);
      await expect(manager.setTime(id, 'p1' as AccountId, 'chat', 100)).rejects.toThrow();
      await expect(manager.setTime(id, host, 'chat', 10)).rejects.toThrow();
      expect((await manager.getSetup(id, 'p1' as AccountId)).times.chat).toBe(90);
      for (const [i, role] of ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].entries()) await manager.presetRole(id, host, i + 1, role);
      await manager.startGame(id, host).completed;
      await manager.dispatch(id, host, { type: 'enterNight' }).completed;
      await manager.dispatch(id, host, { type: 'enterDay' }).completed;
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(91000);
      await manager.setTime(id, host, 'chat', 120);
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(121000);
      expect((await manager.getSetup(id, 'p1' as AccountId)).times.chat).toBe(120);
      await manager.dispatch(id, host, { type: 'nominations' }).completed;
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(21000);
      await expect(manager.setTime(id, host, 'chat', 180)).rejects.toThrow();
      await manager.dispatch(id, 'p1' as AccountId, { type: 'nominate', nominee: 2 }).completed;
      expect((await manager.getGameSnapshot(id, host)).phaseDeadline).toBe(26000);
    } finally { manager.dispose(); }
  });
});
