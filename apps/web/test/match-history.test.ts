import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDemoMatches, recordDemoMatch } from '../src/shared/matchHistory';
import type { DemoMatchRecord } from '../src/shared/matchHistory';

const match: DemoMatchRecord = { id: 'game-1', time: 100, script: '暗流涌动', playerCount: 7, duration: 60, role: '占卜师', faction: 'good', result: 'win', seats: [{seat: 1, name: '旅人', role: '占卜师', faction: 'good', alive: true}], events: [{phase: '结算', text: '善良阵营获胜'}] };
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe('local demo match archive', () => {
  it('retains a completed match for the participant and keeps accounts separate', () => {
    recordDemoMatch('player-a', match);
    expect(readDemoMatches('player-a')).toEqual([match]);
    expect(readDemoMatches('player-b')).toEqual([]);
  });
  it('does not count the same completed game twice after a refresh', () => {
    recordDemoMatch('player-a', match); recordDemoMatch('player-a', match);
    expect(readDemoMatches('player-a')).toHaveLength(1);
  });
  it('returns newest games first for the history page', () => {
    recordDemoMatch('player-a', match); recordDemoMatch('player-a', { ...match, id: 'game-2', time: 200 });
    expect(readDemoMatches('player-a').map(item => item.id)).toEqual(['game-2', 'game-1']);
  });
  it('whitelists public archive fields instead of carrying arbitrary hidden truth', () => {
    recordDemoMatch('player-a', { ...match, secret: 'another player ability log' } as DemoMatchRecord);
    expect(readDemoMatches('player-a')[0]).not.toHaveProperty('secret');
  });
  it('survives damaged storage', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => '{bad', setItem: () => { throw new Error('full'); } });
    expect(readDemoMatches('player-a')).toEqual([]);
    expect(() => recordDemoMatch('player-a', match)).not.toThrow();
  });
});
