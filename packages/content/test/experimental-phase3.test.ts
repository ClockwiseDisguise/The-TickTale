import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { repositoryRoleArticles } from '../src/knowledge/repository-roles.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';
import {getInteractionDescription} from '../src/interaction-rules.js';

const ids = ['engineer', 'hatter', 'kazali', 'golem', 'banshee', 'vizier', 'organgrinder', 'leviathan'];
it('publishes the eight Phase 3 roles, reviewed notes and legal action guidance in the 132-role catalogue', async () => {
  expect(canonicalRoleIds).toHaveLength(132);
  const strategies = (await loadRoleStrategies(canonicalRoleIds)).cards;
  const actions = (await loadRoleActions(canonicalRoleIds)).cards;
  for (const id of ids) {
    const role = publicRoleDescription(id);
    expect(role, id).toBeDefined();
    const article = repositoryRoleArticles[role!.id];
    expect(article?.source.url).toMatch(/^https:\/\/wiki.bloodontheclocktower.com\//);
    expect(article?.source.snapshotSha256).toBe(createHash('sha256').update(JSON.stringify(article!.sections)).digest('hex'));
    for (const purpose of ['overview', 'rules', 'play', 'bluff', 'counter'] as const) expect(article?.sections[purpose]?.length, id).toBeGreaterThan(0);
    expect(strategies[id], id).toContain('【本席真牌打法】');
    expect(actions[id], id).toContain('【硬红线】');
  }
});

it('does not describe Golem kills as executions, or expose secret vote tallies as player evidence', async () => {
  const actions = (await loadRoleActions(canonicalRoleIds)).cards;
  expect(actions.golem).toContain('不是处决');
  expect(actions.organgrinder).toContain('不知道');
  expect(actions.banshee).toContain('0/1/2');
  expect(actions.kazali).toContain('局中');
});
it('keeps the three corrected rules consistent across action, speech and article inputs', async () => {
  const actions = (await loadRoleActions(canonicalRoleIds)).cards;
  const strategies = (await loadRoleStrategies(canonicalRoleIds)).cards;
  for (const [id, title] of [['organgrinder', 'Organgrinder'], ['leviathan', 'Leviathan'], ['vizier', 'Vizier']]) {
    const hard = actions[id!]!.split('【目标优先级】')[0]!.replace('【硬红线】', '').trim();
    const paragraphs = (repositoryRoleArticles[title!]!.sections.rules ?? []).flatMap(block => block.kind === 'p' && 'text' in block ? [block.text] : []).join('\n');
    expect(paragraphs, title).toContain(hard);
    expect(strategies[id!], title).toContain(hard);
  }
  expect(repositoryRoleArticles.Vizier!.sections.bluff).not.toEqual(expect.arrayContaining([expect.objectContaining({text: expect.stringContaining('没有公开身份公告不能')})]));
});
it('pins both newly promoted Kazali interactions to the verified Djinn revision', () => {
  for (const id of ['bounty-hunter-kazali', 'kazali-marionette']) {
    expect(getInteractionDescription(id).source.url).toBe('https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669');
  }
});
