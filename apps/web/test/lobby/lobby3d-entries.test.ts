import { describe, expect, it } from 'vitest';
import { INNER_SLOTS, OUTER_SLOTS, entryById, resolveEntries } from '../../src/features/lobby3d/entries';

const all = { hasActiveRoom: true, isAdmin: true, canSimulate: true };

describe('lobby 3d entries', () => {
  it('offers the manual storyteller assistant without AI mode copy', () => {
    const entry = entryById('simulation');
    expect(entry.title).toBe('说书助手');
    expect(entry.cta).toBe('打开说书助手');
    expect(entry.description).not.toMatch(/AI|模拟方式/);
  });
  it('keeps fixed inner and outer slot counts', () => {
    const { inner, outer } = resolveEntries(all);
    expect(inner).toHaveLength(3);
    expect(outer).toHaveLength(8);
    expect(inner.map(entry => entry?.id)).toEqual([...INNER_SLOTS]);
    expect(outer.map(entry => entry?.id)).toEqual([...OUTER_SLOTS]);
  });

  it('hides the resume slot without an active room', () => {
    const { outer } = resolveEntries({ ...all, hasActiveRoom: false });
    expect(outer[0]).toBeNull();
    expect(outer.slice(1).every(Boolean)).toBe(true);
  });

  it('hides the admin slot for non-admins', () => {
    const { outer } = resolveEntries({ ...all, isAdmin: false });
    expect(outer[5]).toBeNull();
  });

  it('hides the simulation slot when single player is unavailable', () => {
    const { inner } = resolveEntries({ ...all, canSimulate: false });
    expect(inner[1]).toBeNull();
  });

  it('uses unique ids and non-empty copy', () => {
    const ids = [...INNER_SLOTS, ...OUTER_SLOTS];
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach(id => {
      const entry = entryById(id);
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
      expect(entry.cta.length).toBeGreaterThan(0);
    });
  });
});
