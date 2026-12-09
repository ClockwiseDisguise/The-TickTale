import { loadRoleActions } from '@ticktale/content/role-actions';
import { loadStorytellerRoles } from '@ticktale/content/storyteller-roles';
import { expect, it } from 'vitest';
import { loadPersonas } from '../src/personas.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

it('loads a registered Balloonist strategy covering the current nightly rule', async () => {
  const { cards } = await loadRoleStrategies(['balloonist']);
  expect(cards.balloonist).toContain('上一次');
  expect(cards.balloonist).toContain('外来者');
});

it('loads immutable snapshots with a single digest for the shared content release', async () => {
  const strategies = await loadRoleStrategies(['washerwoman', 'fortuneteller', 'scarlet-woman', 'tealady', 'fool', 'assassin']);
  const personas = await loadPersonas();
  expect(strategies.version).toMatch(/\S/);
  expect(strategies.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(personas).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  expect(strategies.cards['scarlet-woman']).toMatch(/\S/);
  expect(strategies.cards.unknown).toMatch(/\S/);
  expect(Object.isFrozen(strategies)).toBe(true);
  expect(Object.isFrozen(strategies.cards)).toBe(true);
  expect(Object.keys(personas.cards)).toEqual(['cold-recorder', 'haughty-miss', 'lazy-slacker', 'old-letter',
    'pink-elf', 'smiling-fox', 'timid-canary']);
  expect(Object.isFrozen(personas)).toBe(true);
  expect(Object.isFrozen(personas.cards)).toBe(true);
  for (const card of Object.values(personas.cards)) {
    expect(Object.keys(card).sort()).toEqual(['avoid', 'id', 'maxBubbles', 'name', 'nickname', 'rewrites', 'stress', 'style', 'summary', 'traits']);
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

it('loads all declared action and storyteller cards through package exports with a shared release digest', async () => {
  const { cards: strategies } = await loadRoleStrategies([]);
  const registeredRoleIds = Object.keys(strategies).filter(id => id !== 'unknown');
  const [actions, directors, personas] = await Promise.all([
    loadRoleActions(registeredRoleIds), loadStorytellerRoles(registeredRoleIds), loadPersonas(),
  ]);
  expect.soft(Object.keys(actions.cards).sort()).toEqual([
    'imp', 'poisoner', 'fortuneteller', 'monk', 'ravenkeeper', 'slayer', 'butler',
    'zombuul', 'pukka', 'shabaloth', 'po', 'godfather', 'devilsadvocate', 'assassin',
    'sailor', 'chambermaid', 'exorcist', 'innkeeper', 'gambler', 'gossip', 'courtier', 'professor', 'moonchild',
    'fanggu', 'vigormortis', 'no-dashii', 'vortox', 'witch', 'cerenovus', 'pithag',
    'dreamer', 'snakecharmer', 'philosopher', 'savant', 'artist', 'juggler', 'sage', 'seamstress', 'barber', 'klutz',
    'acrobat','nightwatchman','fisherman','fearmonger','ojo','goblin','alsaahir','harpy','widow',
    'puzzlemaster','lleech','ogre','huntsman','damsel','lycanthrope','preacher','alchemist','villageidiot',
    'lordoftyphon', 'engineer', 'hatter', 'kazali', 'golem', 'banshee', 'vizier', 'organgrinder', 'leviathan',
    'cultleader', 'psychopath', 'boomdandy', 'alhadikhia', 'legion', 'lil-monsta', 'summoner',
  ].sort());
  expect.soft(Object.keys(directors.cards).sort()).toEqual([
    'imp', 'fortuneteller', 'drunk', 'recluse', 'spy', 'mayor',
    'lunatic', 'pacifist', 'tinker', 'sailor', 'innkeeper', 'goon',
    'savant', 'artist', 'cerenovus', 'mutant', 'pithag', 'barber',
  ].sort());
  for (const snapshot of [actions, directors]) {
    expect(snapshot).toMatchObject({ version: personas.version, digest: personas.digest, rulesSource: personas.rulesSource });
    expect(snapshot.cards.soldier).toBeUndefined();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.cards)).toBe(true);
  }
  for (const [snapshot, min, max, headings] of [
    [actions, 150, 250, ['【硬红线】', '【目标优先级】', '【时机与特例】', '【昼夜联动】']],
    [directors, 120, 200, ['【裁决目标】', '【局势天平策略】', '【典型反例禁忌】']],
  ] as const) {
    for (const [id, body] of Object.entries(snapshot.cards)) {
      if (snapshot === actions && actions.pendingAiCopy.includes(id)) {
        expect(body, id).toBe('');
        continue;
      }
      const length = [...body.replace(/\s/gu, '')].length;
      expect(length, id).toBeGreaterThanOrEqual(min);
      expect(length, id).toBeLessThanOrEqual(max);
      expect(body.match(/^【[^】]+】$/gm), id).toEqual(headings);
      expect(body.split(/^【[^】]+】$/m).slice(1).every(section => !!section.trim()), id).toBe(true);
    }
  }
});
