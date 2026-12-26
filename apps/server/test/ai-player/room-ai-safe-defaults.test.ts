import { expect, it } from 'vitest';
import { createInitialPlayerState, type PlayerContext } from '@ticktale/llm/player';
import { defaultAnswer } from '../../src/application/ai-player/runtime/room-ai-actions.js';

function context(role: string, seat = 1, alignment: 'good' | 'evil' = 'evil'): PlayerContext {
  return {
    day: 1,
    phase: 'night',
    self: { seat, name: '本席', role, alignment, alive: true, deadVoteAvailable: true },
    board: [1, 2, 3, 4, 5].map(s => ({
      seat: s, name: String(s), ...(s === seat ? { isSelf: true as const } : {}),
      alive: s !== 4, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
    })),
    publicLedger: { days: [] },
    publicChat: [],
    privateChat: [],
    information: [{ id: 'r', day: 0, phase: 'night', text: '正式认识', recognition: { demon: 1, minions: [2] } }],
    actions: [{ id: 'choice', day: 0, phase: 'night', text: '上夜选择', targetSeats: [3] }],
    ...createInitialPlayerState([2, 3, 4, 5], { cardId: 'test' }),
  };
}
const one = { kind: 'choosePlayers', candidates: [1, 2, 4, 3, 5], min: 1, max: 1 } as const;

it.each([['imp', 1], ['poisoner', 2], ['assassin', 2]] as const)('avoids self, delivered teammates and dead targets for %s', (role, seat) => {
  for (const random of [() => 0, () => .99]) {
    const answer = defaultAnswer(one, context(role, seat), random);
    expect(answer?.kind).toBe('choosePlayers');
    expect(answer && 'seats' in answer ? answer.seats : []).toHaveLength(1);
    expect([3, 5]).toContain(answer && 'seats' in answer ? answer.seats[0] : undefined);
  }
});

it.each(['fortuneteller', 'monk', 'butler'])('prefers a new living non-self target for %s', role => {
  expect(defaultAnswer({ ...one, candidates: [1, 3, 4, 5] }, context(role, 1, 'good'), () => 0))
    .toEqual({ kind: 'choosePlayers', seats: [5] });
});

it.each(['snakecharmer', 'gambler'])('chooses a fresh living target for %s and can still complete a self-only choice', role => {
  const input = context(role, 1, 'good');
  const candidates = role === 'snakecharmer' ? [1, 3, 5] : [1, 3, 4, 5];
  expect(defaultAnswer({ ...one, candidates }, input, () => 0)).toEqual({ kind: 'choosePlayers', seats: [5] });
  expect(defaultAnswer({ ...one, candidates: [1] }, input, () => 0)).toEqual({ kind: 'choosePlayers', seats: [1] });
});

it('relaxes only as needed to complete the legal minimum, keeping self as the final hostile resort', () => {
  expect(defaultAnswer({ ...one, candidates: [1, 2, 4], min: 2, max: 2 }, context('imp'), () => 0))
    .toEqual({ kind: 'choosePlayers', seats: [4, 2] });
  expect(defaultAnswer({ ...one, candidates: [1, 2, 4], min: 3, max: 3 }, context('imp'), () => 0))
    .toEqual({ kind: 'choosePlayers', seats: [4, 2, 1] });
  expect(defaultAnswer({ ...one, min: 0 }, context('imp'), () => 0)).toEqual({ kind: 'choosePlayers', seats: [] });
});

it('randomizes equally safe legal candidates rather than always selecting the first seat', () => {
  const task = { ...one, candidates: [3, 5] };
  expect(defaultAnswer(task, context('imp'), () => 0)).toEqual({ kind: 'choosePlayers', seats: [3] });
  expect(defaultAnswer(task, context('imp'), () => .99)).toEqual({ kind: 'choosePlayers', seats: [5] });
});

it('never fires optional skills and randomizes mandatory legal choices', () => {
  const options = [{ id: 'a', description: '第一项', targetSeats: [3] }, { id: 'b', description: '第二项', targetSeats: [5] }];
  expect(defaultAnswer({ kind: 'ability', options, allowSkip: true }, context('slayer'), () => 0)).toBeUndefined();
  expect(defaultAnswer({ kind: 'ability', options, allowSkip: false }, context('klutz'), () => .99)).toEqual({ kind: 'ability', optionId: 'b' });
  expect(defaultAnswer({ kind: 'chooseRole', candidates: ['monk', 'soldier'] }, context('philosopher'), () => .99)).toEqual({ kind: 'chooseRole', roleId: 'soldier' });
  expect(defaultAnswer({ kind: 'chooseAlignment', candidates: ['good', 'evil'] }, context('unknown'), () => .99)).toEqual({ kind: 'chooseAlignment', alignment: 'evil' });
});

it('relaxes to a dead teammate before harming a living teammate when no safe opponent is left', () => {
  const input = context('po');
  const known = { ...input, information: [{ id: 'r', day: 0, phase: 'night' as const, text: '认识', recognition: { demon: 1, minions: [2, 4] } }] };
  expect(defaultAnswer({ ...one, candidates: [1, 2, 4] }, known, () => 0)).toEqual({ kind: 'choosePlayers', seats: [4] });
});

it('uses cautious targeting for a Philosopher exercising a gained townsfolk ability', () => {
  expect(defaultAnswer({ ...one, candidates: [1, 3, 4, 5], min: 2, max: 2 }, context('philosopher', 1, 'good'), () => 0))
    .toEqual({ kind: 'choosePlayers', seats: [5, 3] });
});
