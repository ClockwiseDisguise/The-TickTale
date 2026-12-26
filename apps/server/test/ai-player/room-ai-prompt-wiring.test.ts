import type { PlayerContext } from '@ticktale/llm';
import { expect, it } from 'vitest';
import { snapshotPlayerContext } from '../../../../packages/llm/src/player/context.js';
import { createInitialPlayerState } from '../../../../packages/llm/src/player/state.js';

function modelInput(): PlayerContext {
  return {
    day: 2,
    phase: 'day',
    dayStage: 'vote',
    butlerVote: { master: 2, unlocked: true },
    self: { seat: 1, name: '自己', role: 'butler', alignment: 'good', alive: true, deadVoteAvailable: true },
    board: [
      { seat: 1, name: '自己', isSelf: true, alive: true, deadVoteUsed: false, nominatedToday: true, wasNominatedToday: false },
      { seat: 2, name: '对手', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: true },
    ],
    dayCourt: {
      day: 2, stage: 'vote', aliveCount: 2, voteThreshold: 1, onBlock: null,
      highestVotesToBeat: null, votesNeededToLead: 1, executedToday: null,
      active: { mode: 'vote', nominator: 1, nominee: 2, confirmedYesVotes: 0 },
      rounds: [],
    },
    publicLedger: { days: [{ day: 1, nightDeaths: [] }] },
    publicChat: [],
    privateChat: [{ id: 'chat1', day: 1, phase: 'day', channel: 'direct', from: 2, to: 1, text: '原话：“我不是恶魔。”' }],
    information: [{ id: 'j1', day: 0, phase: 'night', text: '正式信息。' }],
    actions: [{ id: 'j2', day: 0, phase: 'night', text: '选择2号。' }],
    ...createInitialPlayerState([2], { cardId: 'pink-elf' }),
  };
}

it('copies only authorized model fields when an upstream row has hidden data', () => {
  function observed(role: string, poisoned: boolean, hiddenMessage: string) {
    const base = modelInput();
    const arg = {
      ...base, requestId: 'host-only', publishOrder: 99,
      self: { ...base.self, drunk: true, serverTime: 1000 },
      board: base.board.map((row, index) => index ? { ...row, role, poisoned } : row),
      privateChat: base.privateChat.map(row => ({ ...row, publishOrder: 8, hiddenMessage })),
    };
    return snapshotPlayerContext(arg);
  }
  const first = observed('imp', true, '秘密 A');
  const second = observed('saint', false, '秘密 B');
  expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  expect(first).toEqual(modelInput());
  expect(first.dayCourt?.active).toMatchObject({ mode: 'vote', nominator: 1, nominee: 2 });
  expect(first.butlerVote).toEqual({ master: 2, unlocked: true });
});

it('copies all original history and leaves accepted model state intact', () => {
  const base = modelInput();
  const state = { thesis: '保留\n原文', reads: {} };
  const body = '「他说：“我是圣徒。”」'.repeat(38);
  const publicChat = Array.from({ length: 80 }, (_, offset) => ({
    id: `chat${offset}`, day: 1, phase: 'day' as const,
    from: { kind: 'spectator' as const, id: 'spec', name: '观众' }, text: body,
  }));
  const input = { ...base, memory: state, publicChat };
  const result = snapshotPlayerContext(input);
  expect(JSON.stringify(result).length).toBeGreaterThan(16_000);
  expect(result.publicChat).toEqual(publicChat);
  expect(result.publicChat[0]).not.toBe(publicChat[0]);
  expect(result.publicChat[0]).toMatchObject({ text: body, from: { kind: 'spectator', id: 'spec', name: '观众' } });
  expect(result.memory).toEqual(state);
  expect(result.memory).not.toBe(state);
});
