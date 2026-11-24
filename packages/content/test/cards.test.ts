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
  expect(Object.keys(personas.cards)).toEqual(['old-letter', 'pink-elf', 'schemer', 'sharp-tongued',
    'soft-hearted', 'stubborn']);
  expect(Object.isFrozen(personas)).toBe(true);
  expect(Object.isFrozen(personas.cards)).toBe(true);
  for (const card of Object.values(personas.cards)) {
    expect(Object.keys(card)).toEqual(expect.arrayContaining(['id', 'name', 'who', 'voice', 'lines']));
    expect(Object.keys(card).every(key => ['id', 'name', 'who', 'voice', 'lines', 'avoid'].includes(key))).toBe(true);
    expect(Object.isFrozen(card)).toBe(true);
    expect(card.lines.length).toBeGreaterThanOrEqual(2);
    expect(card.lines.length).toBeLessThanOrEqual(4);
    for (const line of card.lines) expect(Object.keys(line).sort()).toEqual(['say', 'when']);
  }
});

it('fails missing and noncanonical registered IDs without choosing the unknown card', async () => {
  for (const id of ['not-registered', 'Scarletwoman', 'scarletwoman', 'unknown']) {
    await expect(loadRoleStrategies([id])).rejects.toThrow(id);
  }
  await expect(loadRoleStrategies(['washerwoman', 'washerwoman'])).rejects.toThrow(/Duplicate/);
});
