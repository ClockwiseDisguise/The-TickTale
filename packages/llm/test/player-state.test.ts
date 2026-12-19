import { describe, expect, it } from 'vitest';
import { applyStatePatch, createInitialPlayerState } from '../src/player/state.js';
import type { PlayerStatePatch } from '../src/player/types.js';

const persona = { cardId: 'pink-elf' } as const;
const scope = { seats: [1, 2, 4, 5], roleIds: ['empath', 'imp', 'poisoner', 'monk', 'chef', 'saint'] };
const initial = () => createInitialPlayerState([2, 4], persona);
const claimed = {
  roleId: 'empath', why: 'cover', stage: 'claimed', reading: '有三个邪恶',
  exit: { when: '被追问', line: '收回', how: 'pass' },
} as const;

describe('player state', () => {
  it('initializes empty notebook and keeps persona text out of runtime state', () => {
    const before = createInitialPlayerState([2, 4], persona);
    expect(before).toEqual({
      memory: { notebook: '', board: {} },
      strategy: { bluff: null, stance: 'watch', disclose: 'others-only', push: null, note: '' },
      persona: { cardId: 'pink-elf', mood: { kind: 'calm', intensity: 1 } },
    });
    const after = applyStatePatch(before, { persona: { mood: { kind: 'uneasy', intensity: 2 } } }, scope);
    expect(after.persona.mood).toEqual({ kind: 'uneasy', intensity: 2 });
    expect(after.persona.cardId).toBe('pink-elf');
    expect(before.persona.mood).toEqual({ kind: 'calm', intensity: 1 });
  });

  it('rejects persona text written back into state', () => {
    expect(() => applyStatePatch(initial(), { persona: { who: '改写' } } as PlayerStatePatch, scope)).toThrow();
  });

  it('preserves all values for an empty update', () => {
    const before = initial();
    expect(applyStatePatch(before, {}, scope)).toEqual(before);
  });

  it('replaces notebook verbatim and applies partial mood updates without mutating prior state', () => {
    const before = applyStatePatch(initial(), {
      memory: { notebook: '[D1公聊] 4号认领厨师' },
      persona: { mood: { intensity: 3 } },
    }, scope);
    const after = applyStatePatch(before, {
      memory: { notebook: '[D1公聊] 4号认领厨师\n[推演] 世界A：4号真则2号假' },
      persona: { mood: { kind: 'eager' } },
    }, scope);
    expect(after.memory).toEqual({ notebook: '[D1公聊] 4号认领厨师\n[推演] 世界A：4号真则2号假', board: {} });
    expect(after.persona).toEqual({ ...persona, mood: { kind: 'eager', intensity: 3 } });
    expect(before.memory.notebook).toBe('[D1公聊] 4号认领厨师');
  });

  it('merges memory.board incrementally per seat, deletes with null, and rejects invalid seats, leans or votes', () => {
    const step1 = applyStatePatch(initial(), {
      memory: {
        board: {
          '2': { claim: '占卜师', info: 'D1查1/4是', lean: 'good', vote: 'hold', note: '暂信' },
          '4': { claim: '厨师', info: 'D1邻座邪恶0', lean: 'sus', vote: 'push' },
        },
      },
    }, scope);
    expect(step1.memory.board).toEqual({
      '2': { claim: '占卜师', info: 'D1查1/4是', lean: 'good', vote: 'hold', note: '暂信' },
      '4': { claim: '厨师', info: 'D1邻座邪恶0', lean: 'sus', vote: 'push' },
    });
    const step2 = applyStatePatch(step1, {
      memory: {
        board: {
          '2': { vote: 'willing', note: 'D2与5号逻辑冲突' },
          '4': null,
        },
      },
    }, scope);
    expect(step2.memory.board).toEqual({
      '2': { claim: '占卜师', info: 'D1查1/4是', lean: 'good', vote: 'willing', note: 'D2与5号逻辑冲突' },
    });
    expect(() => applyStatePatch(step2, {
      memory: { board: { '99': { vote: 'push' } } },
    }, scope)).toThrow();
    expect(() => applyStatePatch(step2, {
      memory: { board: { '2': { lean: 'demon' as unknown as 'evil' } } },
    }, scope)).toThrow();
    expect(() => applyStatePatch(step2, {
      memory: { board: { '2': { vote: 'kill' as unknown as 'push' } } },
    }, scope)).toThrow();
  });

  it('clears notebook, bluff and push using their explicit empty values', () => {
    const before = applyStatePatch(initial(), {
      memory: { notebook: '旧笔记' },
      strategy: { bluff: claimed, push: { target: 5 } },
    }, scope);
    const after = applyStatePatch(before, { memory: { notebook: '' }, strategy: { bluff: null, push: null } }, scope);
    expect(after.memory.notebook).toBe('');
    expect(after.strategy).toEqual({ bluff: null, stance: 'watch', disclose: 'others-only', push: null, note: '' });
  });

  it('merges same-role bluff exit fields', () => {
    const before = applyStatePatch(initial(), { strategy: { bluff: claimed } }, scope);
    const after = applyStatePatch(before, {
      strategy: { bluff: { stage: 'dropped', exit: { line: '改口' } } },
    }, scope);
    expect(after.strategy.bluff).toEqual({
      ...claimed, stage: 'dropped', exit: { when: '被追问', line: '改口', how: 'pass' },
    });
  });

  it('requires complete new bluff identity and discards prior optional fields on replacement', () => {
    const before = applyStatePatch(initial(), { strategy: { bluff: claimed } }, scope);
    expect(() => applyStatePatch(before, { strategy: { bluff: { roleId: 'chef' } } }, scope)).toThrow();
    const replacement = { roleId: 'chef', why: 'bait', stage: 'planned' } as const;
    expect(applyStatePatch(before, { strategy: { bluff: replacement } }, scope).strategy.bluff).toStrictEqual(replacement);
  });

  it('adds partial exit metadata to an existing bluff only when supplied', () => {
    const bluff = { roleId: 'empath', why: 'magnet', stage: 'planned' } as const;
    const before = applyStatePatch(initial(), { strategy: { bluff } }, scope);
    const claimed = applyStatePatch(before, { strategy: { bluff: { stage: 'claimed' } } }, scope);
    expect(claimed.strategy.bluff).toStrictEqual({ ...bluff, stage: 'claimed' });
    const covering = applyStatePatch(claimed, { strategy: { bluff: { stage: 'covering', exit: { how: 'jam' } } } }, scope);
    expect(covering.strategy.bluff).toStrictEqual({ ...bluff, stage: 'covering', exit: { how: 'jam' } });
    const after = applyStatePatch(covering, { strategy: { bluff: { exit: { line: '对跳前我说的是零。' } } } }, scope);
    expect(after.strategy.bluff).toStrictEqual({ ...bluff, stage: 'covering', exit: { how: 'jam', line: '对跳前我说的是零。' } });
  });

  it('rejects retired claim message references instead of accepting a legacy patch', () => {
    expect(() => applyStatePatch(initial(), { strategy: { bluff: {
      ...claimed, claimedAt: { day: 1, msgId: 'retired-message-id' },
    } } } as PlayerStatePatch, scope)).toThrow();
  });

  it.each([
    { memory: { notebook: null } },
    { memory: { notebook: 123 } },
    { memory: { notebook: undefined } },
    { memory: { ownInfoTrust: '中等' } },
    { memory: { suspicion: { 2: '中立' } } },
    { memory: { realRole: { 4: { note: '旧字段' } } } },
    { memory: { links: [] } },
    { strategy: { push: { target: 3 } } },
    { strategy: { push: { target: 2, note: '' } } },
    { strategy: { bluff: { ...claimed, roleId: 'unknown' } } },
    { strategy: { bluff: { ...claimed, claimedAt: { day: 1 } } } },
    { strategy: { bluff: { ...claimed, exit: { when: '明天', line: null } } } },
    { strategy: { bluff: { ...claimed, sinceDay: 1 } } },
    { strategy: { bluff: { stage: 'planned' } } },
    { strategy: { note: undefined } },
    { persona: { mood: { intensity: 0 } } },
    { persona: { mood: { intensity: 1.5 } } },
    { persona: { mood: { kind: 'sad' } } },
    { persona: { who: null } },
    { persona: { id: 'card' } },
  ])('rejects an invalid patch %# without changing state', patch => {
    const before = initial();
    expect(() => applyStatePatch(before, patch as PlayerStatePatch, scope)).toThrow();
    expect(before).toEqual(initial());
  });
});
