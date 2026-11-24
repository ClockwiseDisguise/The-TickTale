import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadPlayerPresets, parsePlayerStrategy, parsePlayerTiming, parsePlayerStyle, renderPlayerStyle, speechStyleForOpportunity } from '../../src/application/ai-player/runtime/player-presets.js';

const style = { id: 'check-wording', default: '简短作答。', when: { wording_in_question: '先核对原话。' },
  examples: [{ when: 'wording_in_question', text: '原话是什么？' }, { text: '嗯。' }] };
describe('versioned player presets', () => {
  it('validates style options and selects whole matching examples in specificity order', () => {
    const parsed = parsePlayerStyle({ ...style, examples: [...style.examples].reverse() });
    const full = renderPlayerStyle(parsed, 'wording_in_question')!;
    expect(full.indexOf('原话是什么？')).toBeLessThan(full.indexOf('嗯。'));
    const less = renderPlayerStyle(parsed, 'wording_in_question', full.length - 1);
    expect(less).toContain('原话是什么？');
    expect(less).not.toContain('嗯。');
    expect(renderPlayerStyle(parsed, 'wording_in_question', style.default.length)).toBe(style.default);
    expect(renderPlayerStyle(parsed, undefined, 0)).toBeUndefined();
    expect(renderPlayerStyle(parsed)).not.toContain('原话是什么？');
    expect(renderPlayerStyle(parsePlayerStyle({ id: 'n', default: '自然说话。' }))).toBe('自然说话。');
  });
  it.each([{ ...style, extra: true }, { ...style, when: { xyz: '错' } }, { ...style, examples: [1, 2, 3] },
    { ...style, examples: [{ when: 'xyz', text: '问' }] }, { ...style, examples: [{ text: '界'.repeat(41) }] },
    { ...style, examples: [{ text: '两行\n文字' }] }])('rejects an invalid style before binding a game', invalid => {
    expect(() => parsePlayerStyle(invalid)).toThrow();
  });
  it('never borrows a wording challenge from another recipient, an earlier day, or the wrong conversation', () => {
    const parsed = parsePlayerStyle(style);
    const chat = [{ gameId: 'g', phase: 'day' as const, day: 1, seq: 1, senderId: 'b', recipientId: 'a', body: '原话呢？' }];
    const seat = { gameId: 'g', playerId: 'a', seat: 1, day: 1, phase: 'day' as const, self: { role: null, alignment: null }, players: [], chat };
    const task = { kind: 'reply' as const, id: 'o', reason: '回复', peerId: 'b' };
    expect(speechStyleForOpportunity(parsed, seat, task)).toContain('原话是什么？');
    expect(speechStyleForOpportunity(parsed, seat, { ...task, peerId: 'c' })).not.toContain('原话是什么？');
    expect(speechStyleForOpportunity(parsed, seat, { ...task, kind: 'public' })).not.toContain('原话是什么？');
    expect(speechStyleForOpportunity(parsed, { ...seat, day: 2 }, task)).not.toContain('原话是什么？');
  });
  it('rejects weights or clock ranges outside supported fields and numeric limits', () => {
    for (const preferences of [{ verifyFirst: -0.1, shareEarly: 0.5 }, { verifyFirst: Infinity, shareEarly: 0.5 },
      { verifyFirst: 0, shareEarly: 1, mustVote: 2 }]) expect(() => parsePlayerStrategy({ id: 'bad', preferences })).toThrow();
    const timing = loadPlayerPresets().forGame('g', ['a']).timing;
    for (const edit of [{ bubbleGapMs: [3000, 1000] }, { humanPauseMs: -2 }, { ambientGapMs: [25000, 3e12] }, { priority: 2 }])
      expect(() => parsePlayerTiming({ ...timing, ...edit })).toThrow();
  });
  it('loads relative to the module and reproduces the same binding after reordering members', () => {
    const release = loadPlayerPresets();
    const one = release.forGame('game', ['a', 'b', 'c']), two = release.forGame('game', ['c', 'b', 'a']);
    expect(one.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(one.timing.bubbleGapMs).toEqual([2000, 4000]);
    expect(one.timing.ambientGapMs).toEqual([25000, 45000]);
    expect(one.seat('a')).toEqual(two.seat('a'));
    const ids = Array.from({length: 48}, (_, n) => 'seat-' + n);
    const table = release.forGame('distribution', ids);
    expect(new Set(ids.map(id => table.seat(id).strategyId))).toEqual(new Set(['balanced','share-early','verify-first']));
    expect(new Set(ids.map(id => table.seat(id).styleId))).toEqual(new Set(['neutral','check-wording','plain-spoken']));
    expect(one.seat('a').preferences).toEqual(two.seat('a').preferences);
    expect(() => one.seat('stranger')).toThrow();
  });
  it('cold-loads a copied release, rejects damaged data, and restores the identical binding from disk', () => {
    const stage = mkdtempSync(join(tmpdir(), 'ticktale-preset-'));
    try {
      const live = join(stage, 'deployed'), backup = join(stage, 'backup');
      cpSync(new URL('../../src/application/ai-player/presets', import.meta.url), live, { recursive: true });
      cpSync(live, backup, { recursive: true });
      const manifest = pathToFileURL(join(live, 'manifest.json'));
      const frozen = loadPlayerPresets({ manifest }).forGame('same-game', ['a']);
      writeFileSync(join(live, 'styles/neutral.json'), '{}');
      expect(() => loadPlayerPresets({ manifest })).toThrow();
      expect(frozen.seat('a').style.default).toBeTruthy();
      cpSync(backup, live, { recursive: true });
      const restored = loadPlayerPresets({ manifest }).forGame('same-game', ['a']);
      expect(restored.hash).toBe(frozen.hash);
      expect(restored.seat('a')).toEqual(frozen.seat('a'));
    } finally { rmSync(stage, { recursive: true, force: true }); }
  });
  it('rejects an incompatible or corrupted release while a frozen game keeps its binding', () => {
    const existing = loadPlayerPresets().forGame('game', ['a']);
    const bad = (url: URL) => url.pathname.endsWith('/neutral.json') ? '{"id":"neutral","default":"已变更。"}' : readFileSync(url, 'utf8');
    expect(() => loadPlayerPresets({ read: bad })).toThrow(/neutral/);
    expect(() => loadPlayerPresets({ knowledgeVersion: 'unsupported' })).toThrow();
    expect(existing.seat('a').style.default).toBeTruthy();
  });
});
