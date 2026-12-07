import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

describe('Alsaahir, Princess and Harpy published content', () => {
  it.each([
    ['alsaahir', 'Alsaahir', 'townsfolk', 3588],
    ['princess', '公主', 'townsfolk', 3684],
    ['harpy', '鹰身女妖', 'minion', 3629],
  ] as const)('makes %s discoverable with pinned rules and advice', async (id, name, category, revisionId) => {
    expect(canonicalRoleIds).toContain(id);
    expect(publicRoleDescription(id)).toMatchObject({ name, category });
    for (const section of ['rules', 'play', 'bluff', 'counter'] as const) {
      const article = await readFull(KNOWLEDGE_VERSION, id, section);
      expect(article).toMatchObject({ status: 'available', source: { origin: 'repository', revisionId } });
      expect(article?.source.url).toContain(`&oldid=${revisionId}`);
      expect(article?.paragraphs.length).toBeGreaterThan(0);
    }
  });

  it('provides a strategy for every new role and actions only for the two decision makers', async () => {
    const strategies = await loadRoleStrategies(['alsaahir', 'princess', 'harpy']);
    for (const id of ['alsaahir', 'princess', 'harpy']) {
      expect(strategies.cards[id]).toContain('【本席真牌打法】');
      expect(strategies.cards[id]).toContain('【假跳冒充此牌】');
    }
    const actions = await loadRoleActions(canonicalRoleIds);
    expect(actions.cards.alsaahir).toContain('teamGuess');
    expect(actions.cards.harpy).toBeTruthy();
    expect(actions.cards.princess).toBeUndefined();
    expect(actions).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  });
});
