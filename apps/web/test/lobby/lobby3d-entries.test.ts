import { expect, it } from 'vitest';
import { resolveEntries } from '../../src/features/lobby3d/entries';

const all = { hasActiveRoom: true, isAdmin: true, canSimulate: true };

it('hides the resume slot without an active room', () => {
  const { outer } = resolveEntries({ ...all, hasActiveRoom: false });
  expect(outer[0]).toBeNull();
  expect(outer.slice(1).every(Boolean)).toBe(true);
});

it('hides the admin slot for non-admins', () => {
  const { outer } = resolveEntries({ ...all, isAdmin: false });
  expect(outer[5]).toBeNull();
});

it('puts live storytelling second and hides both local modes when unavailable', () => {
  expect(resolveEntries(all).inner.map(entry => entry?.title)).toEqual(['联机对局', '线下说书', '单人模拟', '钟楼百科']);
  expect(resolveEntries({ ...all, canSimulate: false }).inner.map(entry => entry?.id)).toEqual(['play', undefined, undefined, 'wiki']);
});
