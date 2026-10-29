import { describe, expect, it } from 'vitest';
import { validateCharacterContract } from '../src/index.js';

function check(setup: unknown) {
  return validateCharacterContract({ id: 'setup-role', team: 'townsfolk', hooks: {}, setup });
}

describe('setup declarations', () => {
  it.each([
    { outsiderDelta: [-1, 1] }, { outsiderDelta: 'any' },
    { rules: ['one-evil-townsfolk'] }, { rules: ['demon-neighbor'] },
    { rules: ['no-evil-characters'] }, { rules: ['replace-minions-with-self'] },
    { rules: ['majority-self'] },
  ])('accepts a supported declaration %s', (setup) => {
    expect(check(setup).issues).toEqual([]);
  });

  it.each([[], [1, 1], [1, 1.5], [6], 'all'])('rejects an invalid outsider delta %s', (outsiderDelta) => {
    expect(check({ outsiderDelta }).ok).toBe(false);
  });

  it.each(['all', ['unknown'], ['majority-self', 'majority-self']])('rejects an invalid rule list %s', (rules) => {
    expect(check({ rules }).ok).toBe(false);
  });

  it('keeps minion deltas fixed integers', () => {
    expect(check({ minionDelta: [0, 1] }).ok).toBe(false);
  });

  it('rejects holes in arrays instead of treating them as valid choices or rules', () => {
    expect(check({ outsiderDelta: new Array(1) }).ok).toBe(false);
    expect(check({ rules: new Array(1) }).ok).toBe(false);
  });
});
