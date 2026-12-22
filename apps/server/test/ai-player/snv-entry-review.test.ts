import { expect, it } from 'vitest';
import { artist } from '@ticktale/characters';
import type { AccountId, RoomId } from '@ticktale/core';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '@ticktale/room';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame } from '../../../../packages/room/test/test-kit.js';

it('独立审查：私访问题等待说书人时，重发同一intent可恢复原操作的受理回执', async () => {
  const registry = createTestRegistry(); registry.register(artist);
  const rid = '123456' as RoomId, host = 'host' as AccountId, actor = 'p1' as AccountId;
  const manager = createRoomManager({ registry, repository: createInMemoryRoomRepository(), joinThrottle: createInMemoryJoinThrottle(), random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true, roomId: () => rid, gameId: createTestGameIds(), now: () => 1000 });
  try {
    await createHumanRoom(manager, { accountId: host, displayName: host }, { title: 'entry review', roomKey: 'Night-26', seatCount: 5 });
    const roles = ['artist', 'librarian', 'investigator', 'poisoner', 'imp'];
    for (const [index, role] of roles.entries()) { const id = `p${index + 1}` as AccountId; await manager.join(rid, { accountId: id, displayName: id }, 'Night-26'); await manager.sit(rid, id, index + 1); setTestPreset(manager, rid, index + 1, role); }
    await manager.setScript(rid, host, { id: 'custom', name: 'SNV', roles, minPlayers: 5, maxPlayers: 5 });
    await startTestGame(manager, rid, host).completed;
    await manager.dispatch(rid, host, { type: 'enterNight' }).completed;
    await manager.dispatch(rid, host, { type: 'enterDay' }).completed;
    const command = { type: 'privateVisit', intentId: 'same-visit', request: { type: 'artist', question: '2号是善良的吗？' } } as const;
    const original = manager.dispatch(rid, actor, command);
    await original.accepted;
    await expect.poll(async () => (await manager.pendingDecisions(rid, host))[0]).toBeDefined();
    const replay = manager.dispatch(rid, actor, command);
    await expect(replay.accepted).resolves.toMatchObject({ gameId: expect.any(String) });
    await expect(manager.dispatch(rid,actor,{...command,request:{type:'artist',question:'换一个问题'}}).accepted).rejects.toThrow('标识已用于其他内容');
    await expect(manager.dispatch(rid,actor,{...command,intentId:'another-visit'}).accepted).rejects.toThrow();
    await expect(manager.dispatch(rid,'p2' as AccountId,command).accepted).rejects.toThrow();
    await expect(manager.dispatch(rid,host,command).accepted).rejects.toThrow();
    const pending=(await manager.pendingDecisions(rid,host))[0]!;
    const answer = { type: 'artistAnswer', question: command.request.question, answer: 'yes' };
    await manager.answerDecision(rid, host, pending.id, { reference: answer, message: answer });
    await Promise.all([original.completed,replay.completed]);
  } finally { manager.dispose(); }
});
