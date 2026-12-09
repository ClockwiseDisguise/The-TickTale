import { expect, it } from 'vitest';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { KNOWLEDGE_VERSION, readRoleDocument } from '../src/knowledge/full.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';
import { getInteractionDescription } from '../src/interaction-rules.js';

const ids = ['engineer', 'hatter', 'kazali', 'golem', 'banshee', 'vizier', 'organgrinder', 'leviathan'];
it('publishes the eight Phase 3 roles with Chinese official Wiki articles and empty AI cards', async () => {
  expect(canonicalRoleIds).toHaveLength(132);
  const strategies = (await loadRoleStrategies(canonicalRoleIds)).cards;
  const actions = (await loadRoleActions(canonicalRoleIds)).cards;
  for (const id of ids) {
    const role = publicRoleDescription(id);
    expect(role, id).toBeDefined();
    const article = await readRoleDocument(KNOWLEDGE_VERSION, role!.id);
    expect(article?.source.url, id).toMatch(/^https:\/\/clocktower-wiki\.gstonegames\.com\//);
    expect(article?.source.revisionId, id).toBeGreaterThan(0);
    expect(article?.sections.overview?.length, `${id}/overview`).toBeGreaterThan(0);
    expect(article?.sections.rules?.length, `${id}/rules`).toBeGreaterThan(0);
    expect(strategies[id], id).toBe('');
    expect(actions[id], id).toBe('');
  }
});

it('pins both newly promoted Kazali interactions to the verified Djinn revision', () => {
  for (const id of ['bounty-hunter-kazali', 'kazali-marionette']) {
    expect(getInteractionDescription(id).source.url).toBe('https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669');
  }
});
