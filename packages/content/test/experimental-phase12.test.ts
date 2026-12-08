import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { repositoryRoleArticles } from '../src/knowledge/repository-roles.js';
import { loadRoleStrategies } from '../src/role-strategies.js';
import { loadRoleActions } from '../src/role-actions.js';

const roles = ['puzzlemaster', 'lleech', 'ogre', 'bountyhunter', 'huntsman', 'damsel', 'marionette', 'plaguedoctor', 'boffin', 'pixie', 'hermit',
  'lycanthrope', 'preacher', 'cannibal', 'alchemist', 'mezepheles', 'yaggababble', 'villageidiot', 'lordoftyphon', 'heretic', 'politician'];

it('retains complete reviewed Phase 1–2 summaries and strategy cards in the 125-role catalogue', async () => {
  expect(canonicalRoleIds).toHaveLength(125);
  const strategies = (await loadRoleStrategies(canonicalRoleIds)).cards;
  for (const id of roles) {
    const description = publicRoleDescription(id);
    expect(description, id).toBeDefined();
    const article = repositoryRoleArticles[description!.id];
    expect(article?.source.url, id).toMatch(/^https:\/\/wiki.bloodontheclocktower.com\//);
    if (article?.source.revisionId) expect(article.source.url, id).toContain(`oldid=${article.source.revisionId}`);
    else expect(article?.source.checkedAt, id).toBe('2026-12-08');
    expect(article?.source.snapshotSha256, id).toMatch(/^[a-f0-9]{64}$/);
    expect(article?.source.snapshotSha256, id).toBe(createHash('sha256').update(JSON.stringify(article!.sections)).digest('hex'));
    for (const section of ['overview', 'rules', 'play', 'bluff', 'counter'] as const) expect(article?.sections[section]?.length, `${id}/${section}`).toBeGreaterThan(0);
    for (const heading of ['【本席真牌打法】', '【常见误判防坑】', '【假跳冒充此牌】']) expect(strategies[id], id).toContain(heading);
  }
});

it('provides action cards for player choices and preserves corrected Pixie, Hermit and Alchemist rules', async () => {
  const actions = (await loadRoleActions(canonicalRoleIds)).cards;
  for (const id of ['puzzlemaster', 'lleech', 'ogre', 'huntsman', 'damsel', 'lycanthrope', 'preacher', 'alchemist', 'villageidiot']) expect(actions[id], id).toContain('【硬红线】');
  expect(repositoryRoleArticles.Pixie?.sections.rules?.map(p => p.kind === 'list' ? '' : p.text).join('')).toContain('换角');
  expect(repositoryRoleArticles.Hermit?.sections.rules?.map(p => p.kind === 'list' ? '' : p.text).join('')).toContain('其他外来者能力');
  expect(publicRoleDescription('alchemist')?.text).not.toContain('不在场');
});
