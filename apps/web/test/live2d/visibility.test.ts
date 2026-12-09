import { expect, it } from 'vitest';
import { live2dActive } from '../../src/features/live2d/visibility';

it('shows the mascot only where the chosen mode allows', () => {
  expect(live2dActive('off', true)).toBe(false);
  expect(live2dActive('off', false)).toBe(false);
  expect(live2dActive('game', true)).toBe(true);
  expect(live2dActive('game', false)).toBe(false);
  expect(live2dActive('global', true)).toBe(true);
  expect(live2dActive('global', false)).toBe(true);
});
