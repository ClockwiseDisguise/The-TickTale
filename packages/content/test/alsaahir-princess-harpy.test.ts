import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

describe('Alsaahir, Princess and Harpy published content', () => {
  it.each([
    ['alsaahir', '戏法师', 'townsfolk', 'bluff'],
    ['princess', '公主', 'townsfolk', 'bluff'],
    ['harpy', '鹰身女妖', 'minion', 'counter'],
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

  it('provides a strategy for every new role and actions only for the two decision makers', async () => {
    const strategies = await loadRoleStrategies(['alsaahir', 'princess', 'harpy']);
    for (const id of ['alsaahir', 'princess', 'harpy']) {
      expect(strategies.cards[id]).toBe('');
    }
    const actions = await loadRoleActions(canonicalRoleIds);
    expect(actions.cards.alsaahir).toBe('');
    expect(actions.cards.harpy).toBe('');
    expect(actions.cards.princess).toBeUndefined();
    expect(actions).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  });
});
