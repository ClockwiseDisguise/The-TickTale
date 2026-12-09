import { expect, it } from 'vitest';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { KNOWLEDGE_VERSION, readRoleDocument } from '../src/knowledge/full.js';
import { loadRoleStrategies } from '../src/role-strategies.js';
import { loadRoleActions } from '../src/role-actions.js';

const roles = ['puzzlemaster', 'lleech', 'ogre', 'bountyhunter', 'huntsman', 'damsel', 'marionette', 'plaguedoctor', 'boffin', 'pixie', 'hermit',
  'lycanthrope', 'preacher', 'cannibal', 'alchemist', 'mezepheles', 'yaggababble', 'villageidiot', 'lordoftyphon', 'heretic', 'politician'];

it('retains Phase 1–2 Chinese official Wiki articles and empty AI slots in the 132-role catalogue', async () => {
  expect(canonicalRoleIds).toHaveLength(132);
  const strategies = (await loadRoleStrategies(canonicalRoleIds)).cards;
  for (const id of roles) {
    const description = publicRoleDescription(id);
    expect(description, id).toBeDefined();
    const article = await readRoleDocument(KNOWLEDGE_VERSION, description!.id);
    expect(article?.source.url, id).toMatch(/^https:\/\/clocktower-wiki\.gstonegames\.com\//);
    expect(article?.source.revisionId, id).toBeGreaterThan(0);
    expect(article?.sections.overview?.length, `${id}/overview`).toBeGreaterThan(0);
    expect(article?.sections.rules?.length, `${id}/rules`).toBeGreaterThan(0);
    expect(strategies[id], id).toBe('');
  }
});

it('provides action cards for player choices and preserves Alchemist ability text', async () => {
  const actions = (await loadRoleActions(canonicalRoleIds)).cards;
  for (const id of ['puzzlemaster', 'lleech', 'ogre', 'huntsman', 'damsel', 'lycanthrope', 'preacher', 'alchemist', 'villageidiot']) expect(actions[id], id).toBe('');
  expect((await readRoleDocument(KNOWLEDGE_VERSION, 'Pixie'))?.sections.rules?.length).toBeGreaterThan(0);
  expect((await readRoleDocument(KNOWLEDGE_VERSION, 'Hermit'))?.sections.rules?.length).toBeGreaterThan(0);
  expect(publicRoleDescription('alchemist')?.text).not.toContain('不在场');
});
