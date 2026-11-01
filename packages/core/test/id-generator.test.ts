import { describe, expect, it } from 'vitest';
import { createStubIdGenerator } from '../src/testing/index.js';

describe('createStubIdGenerator', () => {
  it('counts each id kind up deterministically', () => {
    const ids = createStubIdGenerator();

    expect(ids.gameId()).toBe('g1');
    expect(ids.gameId()).toBe('g2');
    expect(ids.roomId()).toBe('100001');
    expect(ids.roomId()).toBe('100002');
    expect(ids.gameId()).toBe('g3');
  });

  it('never repeats a game id within one generator', () => {
    const ids = createStubIdGenerator();
    const seen = new Set<string>();

    for (let i = 0; i < 100; i++) {
      const id = ids.gameId();
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });
});
