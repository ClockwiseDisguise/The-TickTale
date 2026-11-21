import { afterEach, expect, it } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import { createRoomManager, createInMemoryRoomRepository, createInMemoryJoinThrottle, type RoomManagerDeps } from '../src/index.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT } from './test-kit.js';

const host = { accountId: 'host' as AccountId, displayName: '房主' };
const managers: ReturnType<typeof createRoomManager>[] = [];
afterEach(() => managers.splice(0).forEach(manager => manager.dispose()));

function kit(available = true, overrides: Partial<RoomManagerDeps> = {}) {
  let now = 1_000;
  const manager = createRoomManager({
    repository: createInMemoryRoomRepository(), roomId: () => '123456' as RoomId,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(), random: createTestRandom(), gameId: createTestGameIds(),
    now: () => now, aiAvailable: async () => available,
    decideStoryteller: () => async () => { throw new Error('unexpected decision'); },
    ...overrides,
  });
  managers.push(manager);
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  return { manager, advance: async (ms: number) => { manager.tick(); now += ms; manager.tick(); await flush(); }, flush };
}

it('binds AI hosting to the host without auto-seating, and lets the host switch back and forth', async () => {
  const { manager } = kit();
  const room = await manager.create(host, { title: 'AI 房间', roomKey: 'test-key' });
  expect(room.storyteller).toEqual({ kind: 'human', accountId: host.accountId });
  await expect(manager.sit(room.id, host.accountId, 1)).rejects.toMatchObject({ code: 'role-conflict' });
  const [chosen, duplicate] = await Promise.all([
    manager.chooseStoryteller(room.id, host.accountId, 'ai'),
    manager.chooseStoryteller(room.id, host.accountId, 'ai'),
  ]);
  expect(chosen.storyteller).toEqual({ kind: 'ai' });
  expect(chosen.members).toHaveLength(1);
  expect(chosen.members[0]?.seat).toBeNull();
  expect(duplicate.version).toBe(chosen.version);
  await expect(manager.getConfiguration(room.id, host.accountId)).rejects.toMatchObject({ code: 'forbidden' });
  expect(manager).not.toHaveProperty('presetRole');
  expect((await manager.sit(room.id, host.accountId, 1)).members[0]?.seat).toBe(1);
  const human = await manager.chooseStoryteller(room.id, host.accountId, 'human');
  expect(human.storyteller).toEqual({ kind: 'human', accountId: host.accountId });
  expect(human.members[0]?.seat).toBeNull();
  const again = await manager.chooseStoryteller(room.id, host.accountId, 'ai');
  expect(again.storyteller).toEqual({ kind: 'ai' });
  expect(again.members[0]?.seat).toBeNull();
});

it('lets the host hand storyteller authority to a seated member and take it back', async () => {
  const { manager } = kit();
  const room = await manager.create(host, { title: '转让说书人', roomKey: 'test-key' });
  await manager.chooseStoryteller(room.id, host.accountId, 'ai');
  await manager.sit(room.id, host.accountId, 1);
  await manager.join(room.id, { accountId: 'bob' as AccountId, displayName: '鲍勃' }, 'test-key');
  await manager.sit(room.id, 'bob' as AccountId, 2);
  const transferred = await manager.transferStoryteller(room.id, host.accountId, 'bob' as AccountId);
  expect(transferred.storyteller).toEqual({ kind: 'human', accountId: 'bob' });
  expect(transferred.members.find(member => member.accountId === 'bob')?.seat).toBeNull();
  expect(transferred.members.find(member => member.accountId === host.accountId)?.seat).toBe(1);
  const back = await manager.chooseStoryteller(room.id, host.accountId, 'human');
  expect(back.storyteller).toEqual({ kind: 'human', accountId: host.accountId });
  expect(back.members.find(member => member.accountId === host.accountId)?.seat).toBeNull();
});

it('preserves the original AI question after failure and lets the player host retry without reading it', async () => {
  const registry = createTestRegistry();
  const imp = registry.all().find(role => role.id === 'imp')!;
  registry.register({
    ...imp, firstNightOrder: 1,
    hooks: { onFirstNight: async ctx => { await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '秘密裁决' }); } },
  });
  let failed = true;
  const questions: string[] = [];
  const owners: (AccountId | undefined)[] = [];
  const { manager, advance, flush } = kit(true, {
    registry,
    decideStoryteller: (_id, owner) => {
      owners.push(owner);
      return async decision => {
        questions.push(decision.id);
        if (failed) throw new Error('model unavailable');
        return 'good';
      };
    },
  });
  const room = await manager.create(host, { title: '失败重试', roomKey: 'test-key' });
  await manager.chooseStoryteller(room.id, host.accountId, 'ai');
  await manager.sit(room.id, host.accountId, 1);
  await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
  for (let seat = 2; seat <= 5; seat++) {
    const player = { accountId: `p${seat}` as AccountId, displayName: `玩家${seat}` };
    await manager.join(room.id, player, 'test-key');
    await manager.sit(room.id, player.accountId, seat);
  }
  // Billing remains bound to the configuration owner when room management changes hands.
  await manager.transferHost(room.id, host.accountId, 'p2' as AccountId);
  await manager.startGame(room.id, 'p2' as AccountId).completed;
  expect(owners).toEqual([host.accountId]);
  await expect(manager.retryStoryteller(room.id, 'p2' as AccountId)).rejects.toMatchObject({ code: 'invalid-configuration' });
  await advance(2_001);
  const paused = await manager.getGameSnapshot(room.id, 'p2' as AccountId);
  expect(paused.storytellerControl?.status).toBe('failed');
  expect(paused.decisions).toEqual([]);
  await advance(120_000);
  expect(questions).toHaveLength(1);
  await expect(manager.retryStoryteller(room.id, host.accountId)).rejects.toMatchObject({ code: 'forbidden' });
  failed = false;
  await manager.retryStoryteller(room.id, 'p2' as AccountId);
  await flush();
  expect(questions).toEqual([questions[0], questions[0]]);
  const retried = await manager.getGameSnapshot(room.id, 'p2' as AccountId);
  expect(retried.storytellerControl).toMatchObject({ mode: 'automated', version: paused.storytellerControl!.version + 1 });
  await advance(2_001);
  expect((await manager.getGameSnapshot(room.id, 'p2' as AccountId)).view?.phase).toBe('day');
});

it('keeps an unavailable AI choice pending and supports choosing human hosting', async () => {
  const { manager } = kit(false);
  const room = await manager.create(host, { title: '房间', roomKey: 'test-key' });
  await expect(manager.chooseStoryteller(room.id, host.accountId, 'ai')).rejects.toMatchObject({ code: 'ai-model-unavailable' });
  expect((await manager.get(room.id, host.accountId)).members[0]?.seat).toBeNull();
  const human = await manager.chooseStoryteller(room.id, host.accountId, 'human');
  expect(human.storyteller).toEqual({ kind: 'human', accountId: host.accountId });
  await expect(manager.sit(room.id, host.accountId, 1)).rejects.toMatchObject({ code: 'role-conflict' });
});

it('randomly deals in an AI room and automatically completes night, day, execution and the following night without granting the host truth', async () => {
  const { manager, advance, flush } = kit();
  const room = await manager.create(host, { title: 'AI 完整流程', roomKey: 'test-key' });
  await manager.chooseStoryteller(room.id, host.accountId, 'ai');
  await manager.sit(room.id, host.accountId, 1);
  await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
  for (let seat = 2; seat <= 5; seat++) {
    const player = { accountId: `p${seat}` as AccountId, displayName: `玩家${seat}` };
    await manager.join(room.id, player, 'test-key');
    await manager.sit(room.id, player.accountId, seat);
  }
  expect((await manager.getSetup(room.id, host.accountId)).readiness.canStart).toBe(true);
  await manager.startGame(room.id, host.accountId).completed;
  const read = () => manager.getGameSnapshot(room.id, host.accountId);
  expect((await read()).view?.kind).toBe('player');
  await expect(manager.dispatch(room.id, host.accountId, { type: 'enterNight' }).completed).rejects.toMatchObject({ code: 'forbidden' });
  await advance(2_001);
  expect((await read()).view?.phase).toBe('night');
  await advance(2_001);
  expect((await read()).view?.phase).toBe('day');
  await advance(300_001);
  expect((await read()).dayStage).toBe('nominations');
  await advance(30_001);
  expect((await read()).dayStage).toBe('execution');
  await advance(15_001);
  await flush();
  expect((await read()).dayStage).toBe('complete');
  // 处决后的收尾给月之子留 15 秒公开声明窗口：2 秒内不自动入夜。
  await advance(2_001);
  expect((await read()).view?.phase).toBe('day');
  expect((await read()).dayStage).toBe('complete');
  await advance(13_001);
  expect((await read()).view?.phase).toBe('night');
});
