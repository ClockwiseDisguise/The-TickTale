import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

describe('Widow, Poppy Grower and Magician published content', () => {
  it.each([
    ['widow', '寡妇', 'minion', 'counter'],
    ['poppygrower', '罂粟种植者', 'townsfolk', 'bluff'],
    ['magician', '魔术师', 'townsfolk', 'bluff'],
  ] as const)('makes %s discoverable with Chinese official Wiki sections', async (id, name, category, adviceKey) => {
    expect(canonicalRoleIds).toContain(id);
    expect(publicRoleDescription(id)).toMatchObject({ name, category });
    for (const section of ['rules', 'play', adviceKey] as const) {
      const article = await readFull(KNOWLEDGE_VERSION, id, section);
      expect(article?.status, `${id}/${section}`).toBe('available');
      expect(new URL(article!.source.url!).origin).toBe('https://clocktower-wiki.gstonegames.com');
      expect(article?.paragraphs.length, `${id}/${section}`).toBeGreaterThan(0);
    }
  });

  it('provides all three strategies and an action card only for Widow', async () => {
    const strategies = await loadRoleStrategies(['widow', 'poppygrower', 'magician']);
    for (const id of ['widow', 'poppygrower', 'magician']) {
      expect(strategies.cards[id]).toBe('');
    }
    const actions = await loadRoleActions(canonicalRoleIds);
    expect(actions.cards.widow).toBe('');
    expect(actions.cards.poppygrower).toBeUndefined();
    expect(actions.cards.magician).toBeUndefined();
    expect(actions).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  });
});
