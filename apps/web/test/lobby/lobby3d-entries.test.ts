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

it('hides the simulation slot when single player is unavailable', () => {
  const { inner } = resolveEntries({ ...all, canSimulate: false });
  expect(inner[1]).toBeNull();
});
