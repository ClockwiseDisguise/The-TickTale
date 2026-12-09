import { expect, it } from 'vitest';
import { initialAlignment } from '../src/engine/game-options.js';

it('derives initial alignment from team and preserves explicit overrides', () => {
  for (const team of ['townsfolk', 'outsider', 'traveler', 'fabled'] as const) {
    expect(initialAlignment(team)).toBe('good');
  }
  for (const team of ['minion', 'demon'] as const) {
    expect(initialAlignment(team)).toBe('evil');
  }
  expect(initialAlignment('townsfolk', 'evil')).toBe('evil');
  expect(initialAlignment('demon', 'good')).toBe('good');
});
