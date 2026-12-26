import type { PlayerContext, SelfAnchor, StrategyPush } from '@ticktale/llm/player';
import { describe, expect, it } from 'vitest';
import { challengeOnBlock, openNominationPriority } from '../../src/application/ai-player/runtime/nomination-gate.js';

const seats = [1, 2, 3, 4, 5, 6, 7, 8, 11];
const push = { target: 1, day: 2 };
function invite(options: {
  self?: Partial<SelfAnchor>;
  push?: StrategyPush;
  chat?: [number, string, number?][];
  tested?: boolean;
  dead?: boolean;
} = {}) {
  const view: Pick<PlayerContext, 'self' | 'day' | 'board' | 'publicChat'> = {
    day: 2,
    self: { seat: 2, name: '二号', alive: true, role: 'empath', alignment: 'good', deadVoteAvailable: true, ...options.self },
    board: seats.map(seat => ({
      seat, name: String(seat), alive: !(seat === 1 && options.dead), deadVoteUsed: false, nominatedToday: false,
      wasNominatedToday: seat === 3, ...(seat === 1 && options.tested && { publicFlags: ['nominated_before'] }),
    })),
    publicChat: (options.chat ?? []).map(([from, text, day = 2], i) => ({ day, phase: 'day', from, text, id: String(i) })),
  };
  return challengeOnBlock(view, 3, seats.filter(s => s !== 3), ['virgin', 'empath', 'chef'], options.push);
}

describe('two-stage invitation gate', () => {
  it('prioritizes a live push, then key information or mentions before the block', () => {
    expect(openNominationPriority('chef', false, push)).toBe(0);
    expect(openNominationPriority('empath', false)).toBe(1);
    expect(openNominationPriority('chef', true)).toBe(1);
    expect(openNominationPriority('chef', false)).toBe(2);
  });

  it('declines idle seats, but admits the nominee and an evil seat with delivered recognition', () => {
    expect(invite()).toBeUndefined();
    expect(invite({ self: { seat: 3 } })?.priority).toBe(0);
    expect(invite({ self: { alignment: 'evil' } })).toBeUndefined();
    const recognition = { audience: 'minions' as const, demons: [3], minions: [2] };
    expect(invite({ self: { recognition } })).toBeUndefined();
    expect(invite({ self: { alignment: 'evil', recognition } })?.priority).toBe(1);
    expect(invite({ self: { alignment: 'evil', recognition: { ...recognition, demons: [4] } } })).toBeUndefined();
  });

  it('requires a current, legal push and a different public supporter for the same seat', () => {
    const chat: [number, string][] = [[4, '我怀疑1号。']];
    expect(invite({ push, chat })).toBeDefined();
    expect(invite({ push, chat: [[5, '我觉得1号更可疑。']] })).toBeDefined();
    expect(invite({ push, chat: [[5, '我反对改推1号。']] })).toBeUndefined();
    expect(invite({ push, chat, dead: true })).toBeUndefined();
    expect(invite({ push: { ...push, day: 1 }, chat })).toBeUndefined();
    expect(invite({ push, chat: [[2, '我推1号'], [4, '改投11号'], [5, '1号说说？'], [6, '我不怀疑1号'], [7, '提名1号', 1]] })).toBeUndefined();
  });

  it('offers a double claim only to participants and never retests a previously nominated virgin', () => {
    expect(invite({ chat: [[1, '我是共情者'], [2, '我也跳共情者']] })?.conflicts).toEqual(['1:共情者']);
    expect(invite({ chat: [[1, '我是共情者'], [4, '我也跳共情者']] })).toBeUndefined();
    const chat: [number, string][] = [[1, '我是贞洁者'], [2, '我来测1号']];
    expect(invite({ chat })?.conflicts).toEqual(['test:1']);
    expect(invite({ chat: [[1, '我是贞洁者，2号来提我。']] })?.conflicts).toEqual(['test:1']);
    expect(invite({ chat, tested: true })).toBeUndefined();
  });
});
