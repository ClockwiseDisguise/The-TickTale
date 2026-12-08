import { describe, expect, it } from 'vitest';
import { randomSetupPresets, validateGameSetup, type CharacterPlugin } from '../src/index.js';
import { makeRegistry } from './night-test-kit.js';

const ordinary: CharacterPlugin[] = [
  { id: 'villager', team: 'townsfolk', setup: { maxInstances: 3 }, hooks: {} },
  { id: 'town', team: 'townsfolk', hooks: {} }, { id: 'outside', team: 'outsider', hooks: {} },
  { id: 'minion', team: 'minion', hooks: {} }, { id: 'minion2', team: 'minion', hooks: {} },
  { id: 'demon', team: 'demon', setup: { minionDelta: 1, outsiderDelta: 'any', seatTopology: 'evil-contiguous-demon-interior' }, hooks: {} },
  { id: 'imp', team: 'demon', hooks: {} },
];
function validate(roles: string[], extras: CharacterPlugin[] = [], choices?: Map<number, Record<string, string>>) {
  const reg = makeRegistry([...ordinary, ...extras]);
  return validateGameSetup({ players: roles.map((role, i) => ({ seat: i + 1, role,
    alignment: reg.get(role)?.team === 'minion' || reg.get(role)?.team === 'demon' ? 'evil' : 'good' })),
    scriptRoles: reg.all().map(p => p.id), ...(choices ? { setupChoices: choices } : {}) }, reg);
}
describe('declarative setup multiplicity and cyclic topology', () => {
  it('random setup resolves selected disguise dependencies and numeric choices before drawing ordinary slots', () => {
    const masked: CharacterPlugin = { id: 'masked', team: 'minion', setup: {
      requirements: [{ id: 'disguise', kind: 'role', prompt: 'disguise', candidates: () => ['outside'] }],
      dynamic: (_view, choices) => choices.disguise === 'outside' ? { extraRoles: ['outside'], outsiderDelta: [0, 1] } : {},
    }, hooks: {} };
    const reg = makeRegistry([...ordinary, masked]);
    const result = randomSetupPresets({ roles: ['town', 'villager', 'masked', 'imp'], minPlayers: 5, maxPlayers: 15 }, 5, reg,
      { next: () => 0, int: min => min, shuffle: values => values, pick: values => values[0]! });
    expect(result).not.toBeNull();
    expect(result?.find(p => p.role === 'masked')).toMatchObject({ choices: { disguise: 'outside' }, outsiderAdjustment: 0 });
    expect(result?.some(p => p.role === 'outside')).toBe(true);
  });
  it('accepts up to three copies only for a role declaring that capacity', () => {
    expect(validate(['villager', 'villager', 'villager', 'minion', 'imp']).ok).toBe(true);
    expect(validate(['town', 'town', 'town', 'minion', 'imp']).issues.some(i => i.code === 'duplicate-role')).toBe(true);
    expect(validate(['villager', 'villager', 'villager', 'villager', 'outside', 'minion', 'imp']).issues.some(i => i.code === 'duplicate-role')).toBe(true);
  });
  it('accepts an evil line crossing the final and first seats', () => {
    expect(validate(['demon', 'minion', 'town', 'villager', 'minion2']).ok).toBe(true);
  });
  it.each([
    ['demon', 'town', 'minion', 'minion2', 'villager'],
    ['demon', 'minion', 'town', 'minion2', 'villager'],
  ])('rejects noninterior or split mandatory evil seats: %j', (...roles) => {
    expect(validate(roles).issues.some(i => i.code === 'seat-topology')).toBe(true);
  });
  it('applies a selected disguise dependency and variable outsider modifier before composition validation', () => {
    const masked: CharacterPlugin = { id: 'masked', team: 'minion', setup: { dynamic: (_view, choices) => choices.disguise === 'outside'
      ? { extraRoles: ['outside'], outsiderDelta: [0, 1] } : {} }, hooks: {} };
    const result = validate(['villager', 'town', 'outside', 'masked', 'imp'], [masked], new Map([[4, { disguise: 'outside' }]]));
    expect(result.issues.some(i => i.code === 'setup-choice-required')).toBe(true);
    const missing = validate(['villager', 'town', 'villager', 'masked', 'imp'], [masked], new Map([[4, { disguise: 'outside' }]]));
    expect(missing.issues.some(i => i.code === 'missing-extra-role')).toBe(true);
  });
});
