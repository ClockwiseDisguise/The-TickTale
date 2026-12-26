import { describe, expect, it } from 'vitest';
import { applyStatePatch, createInitialPlayerState } from '../src/player/state.js';
import type { PlayerStatePatch } from '../src/player/types.js';

const persona = { cardId: 'pink-elf' } as const;
const scope = { seats: [1, 2, 4, 5], selfSeat: 1, roleIds: ['empath', 'imp', 'poisoner', 'monk', 'chef', 'saint'] };
const initial = () => createInitialPlayerState([2, 4], persona);
const claimed = {
  roleId: 'empath', why: 'cover', stage: 'claimed', reading: '有三个邪恶',
  exit: { when: '被追问', line: '收回', how: 'pass' },
} as const;

describe('player state', () => {
  it('initializes empty thesis/reads without legacy mood and keeps persona text out of runtime state', () => {
    const before = createInitialPlayerState([2, 4], persona);
    expect(before).toEqual({
      memory: { thesis: '', reads: {} },
      strategy: { bluff: null, stance: 'watch', disclose: 'others-only', push: null, whisperIntent: null, note: '' },
      persona: { cardId: 'pink-elf' },
    });
    expect(before.persona).not.toHaveProperty('mood');
  });

  it('rejects legacy persona or mood patches written back into state', () => {
    expect(() => applyStatePatch(initial(), { persona: { who: '改写' } } as PlayerStatePatch, scope)).toThrow();
    expect(() => applyStatePatch(initial(), { persona: { mood: { kind: 'uneasy', intensity: 2 } } } as PlayerStatePatch, scope)).toThrow();
  });

  it('preserves all values for an empty update', () => {
    const before = initial();
    expect(applyStatePatch(before, {}, scope)).toEqual(before);
  });

  it('replaces thesis verbatim without mutating prior state', () => {
    const before = applyStatePatch(initial(), {
      memory: { thesis: '我怀疑4号伪装厨师' },
    }, scope);
    const after = applyStatePatch(before, {
      memory: { thesis: '我怀疑4号和2号双狼，先推4号' },
    }, scope);
    expect(after.memory).toEqual({ thesis: '我怀疑4号和2号双狼，先推4号', reads: {} });
    expect(before.memory.thesis).toBe('我怀疑4号伪装厨师');
  });

  it('merges memory.reads incrementally per seat, deletes with null, and rejects self seat or invalid values', () => {
    const step1 = applyStatePatch(initial(), {
      memory: {
        reads: {
          '2': { claim: '占卜师', info: 'D1查1/4是', lean: 'good', vote: 'hold', note: '暂信' },
          '4': { claim: '厨师', info: 'D1邻座邪恶0', lean: 'sus', vote: 'push' },
        },
      },
    }, scope);
    expect(step1.memory.reads).toEqual({
      '2': { claim: '占卜师', info: 'D1查1/4是', lean: 'good', vote: 'hold', note: '暂信' },
      '4': { claim: '厨师', info: 'D1邻座邪恶0', lean: 'sus', vote: 'push' },
    });
    const step2 = applyStatePatch(step1, {
      memory: {
        reads: {
          '2': { vote: 'willing', note: 'D2与5号逻辑冲突' },
          '4': null,
        },
      },
    }, scope);
    expect(step2.memory.reads).toEqual({
      '2': { claim: '占卜师', info: 'D1查1/4是', lean: 'good', vote: 'willing', note: 'D2与5号逻辑冲突' },
    });
    expect(() => applyStatePatch(step2, {
      memory: { reads: { '1': { lean: 'good', note: '不能在reads里写自己' } } },
    }, scope)).toThrow(/自身座号/);
    expect(() => applyStatePatch(step2, {
      memory: { reads: { '99': { vote: 'push' } } },
    }, scope)).toThrow();
    expect(() => applyStatePatch(step2, {
      memory: { reads: { '2': { lean: 'demon' as unknown as 'evil' } } },
    }, scope)).toThrow();
    expect(() => applyStatePatch(step2, {
      memory: { reads: { '2': { vote: 'kill' as unknown as 'push' } } },
    }, scope)).toThrow();
  });

  it('supports whisperIntent and rejects self target', () => {
    const after = applyStatePatch(initial(), {
      strategy: { whisperIntent: { target: 2, topic: '私下核对共情数字', day: 1 } },
    }, scope);
    expect(after.strategy.whisperIntent).toEqual({ target: 2, topic: '私下核对共情数字', day: 1 });
    expect(() => applyStatePatch(initial(), {
      strategy: { whisperIntent: { target: 1, topic: '找自己私聊' } },
    }, scope)).toThrow(/自身座号/);
  });

  it('clears thesis, bluff, push and whisperIntent using their explicit empty values', () => {
    const before = applyStatePatch(initial(), {
      memory: { thesis: '旧推理' },
      strategy: { bluff: claimed, push: { target: 5, day: 1 }, whisperIntent: { target: 2, topic: '对信息' } },
    }, scope);
    const after = applyStatePatch(before, {
      memory: { thesis: '' },
      strategy: { bluff: null, push: null, whisperIntent: null },
    }, scope);
    expect(after.memory.thesis).toBe('');
    expect(after.strategy).toEqual({ bluff: null, stance: 'watch', disclose: 'others-only', push: null, whisperIntent: null, note: '' });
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
    const stepClaimed = applyStatePatch(before, { strategy: { bluff: { stage: 'claimed' } } }, scope);
    expect(stepClaimed.strategy.bluff).toStrictEqual({ ...bluff, stage: 'claimed' });
    const covering = applyStatePatch(stepClaimed, { strategy: { bluff: { stage: 'covering', exit: { how: 'jam' } } } }, scope);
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
    { memory: { thesis: null } },
    { memory: { thesis: 123 } },
    { memory: { thesis: undefined } },
    { memory: { notebook: '旧字段' } },
    { memory: { board: { '2': { lean: 'sus' } } } },
    { memory: { ownInfoTrust: '中等' } },
    { memory: { suspicion: { 2: '中立' } } },
    { strategy: { push: { target: 3 } } },
    { strategy: { push: { target: 2, note: '' } } },
    { strategy: { bluff: { ...claimed, roleId: 'unknown' } } },
    { strategy: { bluff: { ...claimed, claimedAt: { day: 1 } } } },
    { strategy: { bluff: { ...claimed, exit: { when: '明天', line: null } } } },
    { strategy: { bluff: { ...claimed, sinceDay: 1 } } },
    { strategy: { bluff: { stage: 'planned' } } },
    { strategy: { note: undefined } },
    { persona: { mood: { intensity: 1 } } },
    { persona: { who: null } },
    { persona: { id: 'card' } },
  ])('rejects an invalid patch %# without changing state', patch => {
    const before = initial();
    expect(() => applyStatePatch(before, patch as PlayerStatePatch, scope)).toThrow();
    expect(before).toEqual(initial());
  });
});
