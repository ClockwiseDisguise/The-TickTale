import { expect, it } from 'vitest';
import { createRoomAiMemory } from '../../src/application/ai-player/runtime/room-ai-memory.js';

const intent = { kind: 'direct', peerId: 'b', body: '我先退水。', followUps: ['我是厨师。'] } as const;
const answer = { gameId: 'g', playerId: 'a', requestId: 's', intent,
  memo: { considerRoleId: 'chef', marks: [{ bubble: 0, kind: 'retraction' }, { bubble: 1, kind: 'roleClaim' }] } } as const;
const receipt = { gameId: 'g', playerId: 'a', requestId: 's', bubble: 0, sourceId: 'chat:["g",["a","b"],1]',
  body: intent.body, peerId: 'b', recipients: ['a', 'b'] };
it('keeps intentions private and annotates exactly the confirmed bubble once', () => {
  const memory = createRoomAiMemory('g', ['a', 'b', 'c']);
  memory.rememberResult(answer);
  expect(memory.project('a')).toEqual({ strategy: { considerRoleId: 'chef' }, disclosedToAudience: [] });
  expect(memory.project('b').strategy.considerRoleId).toBeNull();
  for (const edit of [{ gameId: 'old' }, { playerId: 'b' }, { requestId: 'other' }, { peerId: 'c' }, { recipients: ['a'] },
    { bubble: 1 }, { body: '不同的文字' }]) expect(memory.applyDelivery({ ...receipt, ...edit })).toBe(false);
  expect(memory.applyDelivery(receipt)).toBe(true);
  expect(memory.applyDelivery(receipt)).toBe(false);
  expect(memory.project('a').disclosedToAudience).toEqual([{ kind: 'retraction', sourceId: receipt.sourceId }]);
  expect(memory.project('c').disclosedToAudience).toEqual([]);
  memory.dispose();
  expect(memory.applyDelivery({ ...receipt, bubble: 1, body: intent.followUps[0] })).toBe(false);
});
it('allows silence to clear a private plan without recording an event', () => {
  const memory = createRoomAiMemory('g', ['a']);
  memory.rememberResult(answer);
  memory.rememberResult({ ...answer, requestId: 't', intent: { kind: 'silent' }, memo: { considerRoleId: null, reconsiderOn: 'newEvidence' } });
  expect(memory.project('a')).toEqual({ strategy: { considerRoleId: null, reconsiderOn: 'newEvidence' }, disclosedToAudience: [] });
  memory.rememberResult({ ...answer, gameId: 'old' });
  expect(memory.project('a').strategy.considerRoleId).toBeNull();
});
