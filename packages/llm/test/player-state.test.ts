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
  it('initializes other seats and keeps persona text out of runtime state', () => {
    const before = createInitialPlayerState([2, 4], persona);
    expect(before).toEqual({
      memory: {
        ownInfoTrust: '中等', suspicion: { 2: '中立', 4: '中立' },
        realRole: { 2: { candidates: [], note: '' }, 4: { candidates: [], note: '' } }, links: [],
      },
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

  it('merges per-seat maps and applies partial role and mood updates', () => {
    const before = applyStatePatch(initial(), {
      memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: '极低' }], note: '原笔记' } } },
      persona: { mood: { intensity: 3 } },
    }, scope);
    const after = applyStatePatch(before, {
      memory: { suspicion: { 2: '高度怀疑', 4: '高度信任', 5: '比较信任' }, realRole: { 4: { note: '新笔记' }, 5: {} } },
      persona: { mood: { kind: 'eager' } },
    }, scope);
    expect(after.memory.suspicion).toEqual({ 2: '高度怀疑', 4: '高度信任', 5: '比较信任' });
    expect(after.memory.realRole).toEqual({
      2: { candidates: [], note: '' }, 4: { candidates: [{ role: 'imp', sure: '极低' }], note: '新笔记' },
      5: { candidates: [], note: '' },
    });
    expect(after.persona).toEqual({ ...persona, mood: { kind: 'eager', intensity: 3 } });
    expect(before.memory.suspicion).toEqual({ 2: '中立', 4: '中立' });
    expect(before.memory.realRole[4]?.note).toBe('原笔记');
  });

  it.each(['高度怀疑', '有些怀疑', '中立', '比较信任', '高度信任'] as const)(
    'uses the exact suspicion label %s',
    label => {
      const before = applyStatePatch(initial(), { memory: { suspicion: { 2: '高度信任' } } }, scope);
      expect(applyStatePatch(before, { memory: { suspicion: { 2: label } } }, scope).memory.suspicion[2]).toBe(label);
    },
  );

  it.each(['极低', '较低', '中等', '较高', '极高'] as const)('keeps the exact confidence label %s across all state fields', label => {
    const after = applyStatePatch(initial(), { memory: {
      ownInfoTrust: label,
      links: [{ a: 2, b: 4, kind: 'ally', strength: label }],
      realRole: { 4: { candidates: [{ role: 'imp', sure: label }] } },
    } }, scope);
    expect(after.memory.ownInfoTrust).toBe(label);
    expect(after.memory.links[0]?.strength).toBe(label);
    expect(after.memory.realRole[4]?.candidates).toEqual([{ role: 'imp', sure: label }]);
  });

  it.each([0, 0.5, 1, '0.5', '高', null])('rejects numeric or unknown confidence values %s', value => {
    for (const memory of [
      { ownInfoTrust: value },
      { links: [{ a: 2, b: 4, kind: 'ally', strength: value }] },
      { realRole: { 4: { candidates: [{ role: 'imp', sure: value }] } } },
    ]) expect(() => applyStatePatch(initial(), { memory } as PlayerStatePatch, scope)).toThrow();
  });

  it('clears links, bluff and push using their explicit empty values', () => {
    const before = applyStatePatch(initial(), {
      memory: { links: [{ a: 2, b: 4, kind: 'ally', strength: '中等' }] },
      strategy: { bluff: claimed, push: { target: 5 } },
    }, scope);
    const after = applyStatePatch(before, { memory: { links: [] }, strategy: { bluff: null, push: null } }, scope);
    expect(after.memory.links).toEqual([]);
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

  it('creates a bluff with only its role, reason and stage', () => {
    const bluff = { roleId: 'empath', why: 'blend', stage: 'planned' } as const;
    expect(applyStatePatch(initial(), { strategy: { bluff } }, scope).strategy.bluff).toStrictEqual(bluff);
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

  it('clears candidates immediately without changing the retained note or prior state', () => {
    const before = applyStatePatch(initial(), { memory: { realRole: { 4: {
      note: '原笔记', candidates: [{ role: 'poisoner', sure: '较高' }, { role: 'empath', sure: '较低' }],
    } } } }, scope);
    const patch = { memory: { realRole: { 4: { candidates: [] } } } };
    const first = applyStatePatch(before, patch, scope);
    expect(first.memory.realRole[4]).toEqual({ note: '原笔记', candidates: [] });
    expect(applyStatePatch(first, patch, scope)).toEqual(first);
    expect(before.memory.realRole[4]?.candidates[0]?.sure).toBe('较高');
  });

  it('replaces only the specified seat candidates and preserves model order and independent labels', () => {
    const before = applyStatePatch(initial(), { memory: { realRole: { 4: {
      candidates: [{ role: 'imp', sure: '较高' }, { role: 'empath', sure: '中等' }],
    } } } }, scope);
    const patch = { memory: { realRole: { 4: { candidates: [
      { role: 'empath', sure: '极高' }, { role: 'poisoner', sure: '极低' }, { role: 'chef', sure: '极高' },
    ] } } } } as const;
    const first = applyStatePatch(before, patch, scope);
    expect(first.memory.realRole[4]?.candidates).toEqual(patch.memory.realRole[4].candidates);
    expect(first.memory.realRole[2]).toEqual(before.memory.realRole[2]);
    expect(applyStatePatch(first, patch, scope)).toEqual(first);
  });

  it.each([
    { memory: { ownInfoTrust: NaN } },
    { memory: { ownInfoTrust: Infinity } },
    { memory: { links: [{ a: 2, b: 4, kind: 'ally', strength: -Infinity }] } },
    { memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: NaN }] } } } },
    { memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: '极低' }, { role: 'imp', sure: '极高' }] } } } },
    { memory: { realRole: { 4: { candidates: [{ role: 'EMPATH', sure: '极高' }] } } } },
    { memory: { realRole: { 3: {} } } },
    { memory: { suspicion: { 2: 0.5 } } },
    { memory: { suspicion: { 2: '怀疑' } } },
    { memory: { suspicion: { '02': '中立' } } },
    { memory: { suspicion: { 3: '中立' } } },
    { memory: { links: [{ a: 2, b: 3, kind: 'ally', strength: '极低' }] } },
    { memory: { links: null } },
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
