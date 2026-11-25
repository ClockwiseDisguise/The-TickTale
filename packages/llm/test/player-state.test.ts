import { describe, expect, it } from 'vitest';
import { applyStatePatch, createInitialPlayerState } from '../src/player/state.js';
import type { PlayerState, PlayerStatePatch } from '../src/player/types.js';

const persona = { cardId: 'pink-elf' } as const;
const scope = { seats: [1, 2, 4, 5], roleIds: ['empath', 'imp', 'poisoner', 'monk', 'chef', 'saint'] };
const initial = () => createInitialPlayerState([2, 4], persona);
const claimed = {
  roleId: 'empath', why: 'cover', stage: 'claimed', reading: '有三个邪恶',
  claimedAt: { day: 1, msgId: 'chat-1' }, exit: { when: '被追问', line: '收回', how: 'pass' },
} as const;

describe('player state', () => {
  it('initializes other seats and keeps persona text out of runtime state', () => {
    const before = createInitialPlayerState([2, 4], persona);
    expect(before).toEqual({
      memory: {
        ownInfoTrust: 0.5, suspicion: { 2: '中立', 4: '中立' },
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
      memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: 0.1 }], note: '原笔记' } } },
      persona: { mood: { intensity: 3 } },
    }, scope);
    const after = applyStatePatch(before, {
      memory: { suspicion: { 2: '高度怀疑', 4: '高度信任', 5: '比较信任' }, realRole: { 4: { note: '新笔记' }, 5: {} } },
      persona: { mood: { kind: 'eager' } },
    }, scope);
    expect(after.memory.suspicion).toEqual({ 2: '高度怀疑', 4: '高度信任', 5: '比较信任' });
    expect(after.memory.realRole).toEqual({
      2: { candidates: [], note: '' }, 4: { candidates: [{ role: 'imp', sure: 0.1 }], note: '新笔记' },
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

  it('clamps trust and link weights to inclusive bounds', () => {
    const before = applyStatePatch(initial(), {
      memory: { ownInfoTrust: -1, links: [{ a: 2, b: 4, kind: 'ally', strength: 42 }, { a: 4, b: 5, kind: 'opposed', strength: -2 }] },
    }, scope);
    expect(before.memory.ownInfoTrust).toBe(0);
    expect(before.memory.links.map(link => link.strength)).toEqual([1, 0]);
    expect(applyStatePatch(before, { memory: { ownInfoTrust: 2 } }, scope).memory.ownInfoTrust).toBe(1);
  });

  it('clears links, bluff and push using their explicit empty values', () => {
    const before = applyStatePatch(initial(), {
      memory: { links: [{ a: 2, b: 4, kind: 'ally', strength: 0.5 }] },
      strategy: { bluff: claimed, push: { target: 5 } },
    }, scope);
    const after = applyStatePatch(before, { memory: { links: [] }, strategy: { bluff: null, push: null } }, scope);
    expect(after.memory.links).toEqual([]);
    expect(after.strategy).toEqual({ bluff: null, stance: 'watch', disclose: 'others-only', push: null, note: '' });
  });

  it('merges same-role bluff exit fields and fully replaces the declaration reference', () => {
    const before = applyStatePatch(initial(), { strategy: { bluff: claimed } }, scope);
    const after = applyStatePatch(before, {
      strategy: { bluff: { stage: 'dropped', exit: { line: '改口' }, claimedAt: { day: 2, msgId: 'chat-2' } } },
    }, scope);
    expect(after.strategy.bluff).toEqual({
      ...claimed, stage: 'dropped', exit: { when: '被追问', line: '改口', how: 'pass' }, claimedAt: { day: 2, msgId: 'chat-2' },
    });
  });

  it('requires complete new bluff identity and discards prior optional fields on replacement', () => {
    const before = applyStatePatch(initial(), { strategy: { bluff: claimed } }, scope);
    expect(() => applyStatePatch(before, { strategy: { bluff: { roleId: 'chef' } } }, scope)).toThrow();
    const replacement = { roleId: 'chef', why: 'bait', stage: 'dropped', exit: { when: '', line: '是我编的。' } } as const;
    expect(applyStatePatch(before, { strategy: { bluff: replacement } }, scope).strategy.bluff).toEqual(replacement);
  });

  it('decays an omitted old candidate over consecutive replacement rounds', () => {
    const before: PlayerState = {
      ...initial(),
      memory: { ownInfoTrust: 0.5, suspicion: { 4: '中立' }, links: [], realRole: { 4: { note: '原笔记', candidates: [
        { role: 'poisoner', sure: 0.4 }, { role: 'empath', sure: 0.15 },
      ] } } },
    };
    const patch = { memory: { realRole: { 4: { candidates: [] } } } };
    const first = applyStatePatch(before, patch, scope);
    const second = applyStatePatch(first, patch, scope);
    expect(first.memory.realRole[4]).toEqual({ note: '原笔记', candidates: [{ role: 'poisoner', sure: 0.25 }] });
    expect(second.memory.realRole[4]).toEqual({ note: '原笔记', candidates: [{ role: 'poisoner', sure: 0.1 }] });
    expect(before.memory.realRole[4]?.candidates[0]?.sure).toBe(0.4);
  });

  it('scales only mass above each lower bound while increasing established and new candidates', () => {
    const before: PlayerState = {
      ...initial(),
      memory: { ownInfoTrust: 0.5, suspicion: {}, links: [], realRole: { 4: { note: '', candidates: [
        { role: 'imp', sure: 0.6 }, { role: 'empath', sure: 0.3 },
      ] } } },
    };
    const patch = { memory: { realRole: { 4: { candidates: [
      { role: 'empath', sure: 1 }, { role: 'poisoner', sure: 1 }, { role: 'chef', sure: 1 },
    ] } } } };
    const first = applyStatePatch(before, patch, scope);
    const candidates = first.memory.realRole[4]?.candidates ?? [];
    expect(candidates.map(entry => entry.role)).toEqual(['imp', 'empath', 'poisoner', 'chef']);
    expect(candidates[0]?.sure).toBeCloseTo(0.45, 15);
    expect(candidates[1]?.sure).toBeCloseTo(0.35, 15);
    expect(candidates[2]?.sure).toBeCloseTo(0.1, 15);
    expect(candidates[3]?.sure).toBeCloseTo(0.1, 15);
    expect(candidates.reduce((sum, candidate) => sum + candidate.sure, 0)).toBeLessThanOrEqual(1);
    const second = applyStatePatch(first, patch, scope);
    const next = second.memory.realRole[4]?.candidates ?? [];
    expect(next.map(entry => entry.role)).toEqual(['empath', 'imp', 'poisoner', 'chef']);
    expect(next[0]?.sure).toBeCloseTo(0.3875, 15);
    expect(next[1]?.sure).toBeCloseTo(0.3, 15);
    expect(next[2]?.sure).toBeCloseTo(0.15625, 15);
    expect(next[3]?.sure).toBeCloseTo(0.15625, 15);
    expect(next.reduce((sum, candidate) => sum + candidate.sure, 0)).toBeLessThanOrEqual(1);
  });

  it('caps additions at 0.15 and preserves input order for ties', () => {
    const after = applyStatePatch(initial(), { memory: { realRole: { 4: { candidates: [
      { role: 'saint', sure: 10 }, { role: 'monk', sure: 1 }, { role: 'chef', sure: -1 },
    ] } } } }, scope);
    expect(after.memory.realRole[4]?.candidates).toEqual([{ role: 'saint', sure: 0.15 }, { role: 'monk', sure: 0.15 }]);
  });

  it.each([
    { memory: { ownInfoTrust: NaN } },
    { memory: { ownInfoTrust: Infinity } },
    { memory: { links: [{ a: 2, b: 4, kind: 'ally', strength: -Infinity }] } },
    { memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: NaN }] } } } },
    { memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: 0 }, { role: 'imp', sure: 1 }] } } } },
    { memory: { realRole: { 4: { candidates: [{ role: 'EMPATH', sure: 1 }] } } } },
    { memory: { realRole: { 3: {} } } },
    { memory: { suspicion: { 2: 0.5 } } },
    { memory: { suspicion: { 2: '怀疑' } } },
    { memory: { suspicion: { '02': '中立' } } },
    { memory: { suspicion: { 3: '中立' } } },
    { memory: { links: [{ a: 2, b: 3, kind: 'ally', strength: 0 }] } },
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
