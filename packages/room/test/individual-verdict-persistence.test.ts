import { expect, it } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager, type FinishedGame, type RoomActor } from '../src/index.js';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame, TEST_SCRIPT } from './test-kit.js';

it('passes explicit personal wins and losses to persistence even when they differ from team alignment', async () => {
  const registry = createTestRegistry();
  registry.register({ id: 'washerwoman', team: 'townsfolk', hooks: {
    winCondition: ctx => ctx.clock.phase === 'day' ? { winner: 'good', reason: 'review-personal-result' } : null,
    onFinalVerdict: (_ctx, verdict) => ({ ...verdict, playerVerdicts: { 1: 'lose', 4: 'win' } }),
  } });
  const finished: FinishedGame[] = [];
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(),
    keys: createTestRoomKeyHasher(), random: createTestRandom(7), gameId: createTestGameIds(), now: () => 1000,
    roomId: () => '121008' as RoomId, onGameFinished: result => { finished.push(structuredClone(result)); } });
  const host: RoomActor = { accountId: 'review-host' as AccountId, displayName: '说书人' };
  const room = await createHumanRoom(manager, host, { title: '个人胜负回归', roomKey: 'Review-26', seatCount: 5 });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  for (let i = 0; i < 5; i++) {
    const actor: RoomActor = { accountId: `review-player-${i}` as AccountId, displayName: `玩家${i + 1}` };
    await manager.join(room.id, actor, 'Review-26'); await manager.sit(room.id, actor.accountId, i + 1);
    setTestPreset(manager, room.id, i + 1, roles[i]!);
  }
  await manager.setScript(room.id, host.accountId, TEST_SCRIPT);
  await startTestGame(manager, room.id, host.accountId).completed;
  await manager.dispatch(room.id, host.accountId, { type: 'enterNight' }).completed;
  await manager.dispatch(room.id, host.accountId, { type: 'enterDay' }).completed;
  await manager.dispatch(room.id, host.accountId, { type: 'endDay' }).completed;
  expect(finished).toHaveLength(1);
  expect(finished[0]!.players.find(p => p.seat === 1)).toMatchObject({ alignment: 'good', won: false });
  expect(finished[0]!.players.find(p => p.seat === 4)).toMatchObject({ alignment: 'evil', won: true });
  expect(finished[0]!.players.find(p => p.seat === 2)).toMatchObject({ alignment: 'good', won: true });
  expect(finished[0]!.players.find(p => p.seat === 5)).toMatchObject({ alignment: 'evil', won: false });
});
