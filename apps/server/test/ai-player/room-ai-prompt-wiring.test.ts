import type { PlayerContext } from '@ticktale/llm';
import { expect, it } from 'vitest';
import { snapshotPlayerContext } from '../../../../packages/llm/src/player/context.js';
import { createInitialPlayerState } from '../../../../packages/llm/src/player/state.js';

function modelInput(): PlayerContext {
  return {
    self: { seat: 1, name: '自己', role: 'butler', alignment: 'good', alive: true, day: 2, phase: 'day', dayStage: 'vote',
      table: [{ seat: 1, name: '自己', alive: true }, { seat: 2, name: '对手', alive: true }],
      pendingNomination: { nominator: 1, nominee: 2 },
      voting: { nominator: 1, nominee: 2, threshold: 2, ballots: [{ seat: 2, raised: true, counted: false }] },
      butlerVote: { master: 2, unlocked: true } },
    information: [{ id: 'j1', day: 0, phase: 'night', text: '正式信息。' }],
    actions: [{ id: 'j2', day: 0, phase: 'night', text: '选择2号。' }],
    log: [{ id: 'chat1', day: 1, phase: 'day', kind: 'chat', from: 2, to: 1, text: '原话：“我不是恶魔。”' }],
    ...createInitialPlayerState([2], { habit: '直接。', example: '你有证据吗？' }),
  };
}

it('copies only authorized model fields when an upstream row has hidden data', () => {
  function observed(role: string, poisoned: boolean, hiddenMessage: string) {
    const base = modelInput();
    const arg = { ...base, requestId: 'host-only', publishOrder: 99,
      self: { ...base.self, drunk: true, serverTime: 1000,
        table: base.self.table.map((row, index) => index ? { ...row, role, poisoned } : row) },
      log: base.log.map(row => ({ ...row, publishOrder: 8, hiddenMessage })),
    };
    return snapshotPlayerContext(arg);
  }
  const first = observed('imp', true, '秘密 A');
  const second = observed('saint', false, '秘密 B');
  expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  expect(first).toEqual(modelInput());
  expect(Object.keys(first)).toEqual(['self', 'information', 'actions', 'log', 'memory', 'strategy', 'persona']);
  expect(first.self.voting?.ballots).toEqual([{ seat: 2, raised: true, counted: false }]);
  expect(first.self.butlerVote).toEqual({ master: 2, unlocked: true });
});

it('copies all original history and leaves accepted model state and candidate weights intact', () => {
  const base = modelInput();
  const candidates = [{ role: 'imp', sure: 0.87 }] as const;
  const state = { ...base.memory, realRole: { 2: { candidates, note: '保留\n原文' } } };
  const body = '「他说：“我是圣徒。”」'.repeat(38);
  const log = Array.from({ length: 80 }, (_, offset) => ({ id: `chat${offset}`, kind: 'chat' as const, day: 1,
    phase: 'day' as const, from: { kind: 'spectator' as const, id: 'spec', name: '观众' }, text: body }));
  const input = { ...base, memory: state, log };
  const result = snapshotPlayerContext(input);
  expect(JSON.stringify(result).length).toBeGreaterThan(16_000);
  expect(result.log).toEqual(log);
  expect(result.log[0]).not.toBe(log[0]);
  expect(result.log[0]).toMatchObject({ text: body, from: { kind: 'spectator', id: 'spec', name: '观众' } });
  expect(result.memory).toEqual(state);
  expect(result.memory.realRole[2]?.candidates).not.toBe(candidates);
});
