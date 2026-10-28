import { describe, expect, it } from 'vitest';
import { clockwiseOrder, executionCandidate, acceptVote, validateSelection, baseDistribution, detectWinner } from '../src/features/game/rules';

describe('游戏规则边界', () => {
  it('从被提名者下一位顺时针投票，被提名者最后投', () => {
    expect(clockwiseOrder(['a', 'b', 'c', 'd'], 'b')).toEqual(['c', 'd', 'a', 'b']);
  });
  it('唯一最高且达到存活半数才能成为处决候选', () => {
    expect(executionCandidate([{ targetId: 'a', votes: 4 }, { targetId: 'b', votes: 3 }], 7)).toBe('a');
    expect(executionCandidate([{ targetId: 'a', votes: 3 }], 7)).toBeNull();
  });
  it('并列最高清除候选，只有超过平票才恢复', () => {
    const tied = [{ targetId: 'a', votes: 4 }, { targetId: 'b', votes: 4 }];
    expect(executionCandidate(tied, 7)).toBeNull();
    expect(executionCandidate([...tied, { targetId: 'c', votes: 5 }], 7)).toBe('c');
  });
  it('死者必须明确使用未消耗的死亡票', () => {
    expect(acceptVote(false, false, true, false)).toEqual({ counted: false, consumed: false });
    expect(acceptVote(false, false, true, true)).toEqual({ counted: true, consumed: true });
    expect(acceptVote(false, true, true, true)).toEqual({ counted: false, consumed: false });
    expect(acceptVote(true, false, true, false)).toEqual({ counted: true, consumed: false });
  });
  it('选择必须符合范围、数量与唯一性', () => {
    expect(validateSelection(['a', 'a'], ['a', 'b'], 2, 2)).toBe(false);
    expect(validateSelection(['a', 'x'], ['a', 'b'], 2, 2)).toBe(false);
    expect(validateSelection(['a', 'b'], ['a', 'b'], 2, 2)).toBe(true);
  });
  it('7人与15人的基础比例准确', () => {
    expect(baseDistribution(7)).toEqual({ townsfolk: 5, outsider: 0, minion: 1, demon: 1 });
    expect(baseDistribution(15)).toEqual({ townsfolk: 9, outsider: 2, minion: 3, demon: 1 });
  });
  it('恶魔全灭与仅剩两人同时触发时善良优先', () => {
    expect(detectWinner(2, 0, false)).toBe('good');
    expect(detectWinner(2, 1, false)).toBe('evil');
    expect(detectWinner(5, 1, true)).toBe('evil');
    expect(detectWinner(5, 1, false)).toBeNull();
  });
});
