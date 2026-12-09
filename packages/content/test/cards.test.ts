import { loadRoleActions } from '@ticktale/content/role-actions';
import { loadStorytellerRoles } from '@ticktale/content/storyteller-roles';
import { expect, it } from 'vitest';
import { getInteractionDescription, interactionDescriptions } from '../src/interaction-rules.js';
import { loadPersonas } from '../src/personas.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

it('loads immutable snapshots with a single digest for the shared content release', async () => {
  const strategies = await loadRoleStrategies(['washerwoman', 'fortuneteller', 'scarlet-woman', 'tealady', 'fool', 'assassin']);
  const personas = await loadPersonas();
  expect(strategies.version).toMatch(/\S/);
  expect(strategies.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(personas).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  expect(strategies.cards['scarlet-woman']).toMatch(/\S/);
  expect(strategies.cards.unknown).toMatch(/\S/);
  for (const snapshot of [strategies, personas]) {
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.cards)).toBe(true);
  }
  for (const card of Object.values(personas.cards)) {
    expect(Object.isFrozen(card)).toBe(true);
    for (const array of [card.traits, card.style, card.rewrites, card.avoid]) expect(Object.isFrozen(array)).toBe(true);
    for (const rewrite of card.rewrites) {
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

it('loads declared action and storyteller cards through package exports with a shared release digest', async () => {
  const strategies = await loadRoleStrategies([]);
  const registeredRoleIds = Object.keys(strategies.cards).filter(id => id !== 'unknown');
  const [actions, directors] = await Promise.all([
    loadRoleActions(registeredRoleIds), loadStorytellerRoles(registeredRoleIds),
  ]);
  expect(actions.cards.imp).toMatch(/\S/);
  expect(directors.cards.drunk).toMatch(/\S/);
  for (const snapshot of [actions, directors]) {
    expect(snapshot).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
    expect(snapshot.cards.soldier).toBeUndefined();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.cards)).toBe(true);
    for (const [id, body] of Object.entries(snapshot.cards)) {
      if (snapshot === actions && actions.pendingAiCopy.includes(id)) expect(body, id).toBe('');
      else expect(body.trim(), id).not.toBe('');
    }
  }
});

it('ships versioned public rules with explicit support boundaries and no executable policy', () => {
  expect(interactionDescriptions.length).toBeGreaterThan(0);
  expect(new Set(interactionDescriptions.map(rule => rule.id)).size).toBe(interactionDescriptions.length);
  const rule = getInteractionDescription('recluse-sage');
  expect(rule.participants).toEqual(['recluse', 'sage']);
  expect(rule.source.url).toContain('oldid=');
  expect(Object.isFrozen(rule)).toBe(true);
  expect(rule).not.toHaveProperty('hooks');
  expect(() => getInteractionDescription('missing')).toThrow();
});
