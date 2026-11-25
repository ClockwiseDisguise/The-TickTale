import { expect, it } from 'vitest';
import { loadPersonas } from '../src/personas.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

it('loads immutable snapshots with a single digest for the shared content release', async () => {
  const strategies = await loadRoleStrategies(['washerwoman', 'fortuneteller', 'scarlet-woman']);
  const personas = await loadPersonas();
  expect(strategies.version).toMatch(/\S/);
  expect(strategies.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(personas).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  expect(Object.keys(strategies.cards)).toHaveLength(29);
  expect(strategies.cards['scarlet-woman']).toMatch(/\S/);
  expect(strategies.cards.unknown).toMatch(/\S/);
  expect(Object.isFrozen(strategies)).toBe(true);
  expect(Object.isFrozen(strategies.cards)).toBe(true);
  expect(Object.keys(personas.cards)).toEqual(['cold-recorder', 'haughty-miss', 'lazy-slacker', 'old-letter',
    'pink-elf', 'smiling-fox', 'timid-canary']);
  expect(Object.isFrozen(personas)).toBe(true);
  expect(Object.isFrozen(personas.cards)).toBe(true);
  for (const card of Object.values(personas.cards)) {
    expect(Object.keys(card).sort()).toEqual(['avoid', 'id', 'maxBubbles', 'name', 'rewrites', 'stress', 'style', 'summary', 'traits']);
    expect(Object.isFrozen(card)).toBe(true);
    for (const array of [card.traits, card.style, card.rewrites, card.avoid]) expect(Object.isFrozen(array)).toBe(true);
    for (const rewrite of card.rewrites) {
      expect(Object.keys(rewrite).sort()).toEqual(['plain', 'say']);
      expect(Object.isFrozen(rewrite)).toBe(true);
      expect(Object.isFrozen(rewrite.say)).toBe(true);
    }
  }
});

it('fails missing and noncanonical registered IDs without choosing the unknown card', async () => {
  for (const id of ['not-registered', 'Scarletwoman', 'scarletwoman', 'unknown']) {
    await expect(loadRoleStrategies([id])).rejects.toThrow(id);
  }
  await expect(loadRoleStrategies(['washerwoman', 'washerwoman'])).rejects.toThrow(/Duplicate/);
});
