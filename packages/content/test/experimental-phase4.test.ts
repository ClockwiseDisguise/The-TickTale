import { expect, it } from 'vitest';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';
import { getInteractionDescription, interactionDescriptions } from '../src/interaction-rules.js';

const roles = [
  ['cultleader', '异教领袖'], ['psychopath', '精神病患者'], ['boomdandy', '炸弹人'],
  ['alhadikhia', '哈迪寂亚'], ['legion', '军团'], ['lil-monsta', '小怪宝'],
  ['summoner', '召唤师'],
] as const;

it('serves the seven Phase 4 Chinese official Wiki articles through the versioned knowledge API', async () => {
  expect(canonicalRoleIds).toHaveLength(132);
  for (const [id, name] of roles) {
    expect(publicRoleDescription(id)?.name, id).toBe(name);
    for (const purpose of ['overview', 'rules'] as const) {
      const section = await readFull(KNOWLEDGE_VERSION, id, purpose);
      expect(section?.status, `${id}/${purpose}`).toBe('available');
      expect(section?.paragraphs.length, `${id}/${purpose}`).toBeGreaterThan(0);
      expect(new URL(section!.source.url!).origin).toBe('https://clocktower-wiki.gstonegames.com');
      expect(section!.source.revisionId).toBeGreaterThan(0);
    }
  }
});

it('loads the seven empty AI copy placeholders in the same release snapshot', async () => {
  const ids = roles.map(([id]) => id);
  const strategies = await loadRoleStrategies(ids);
  const actions = await loadRoleActions(canonicalRoleIds);
  expect(actions).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  expect(actions.pendingAiCopy).toEqual(strategies.pendingAiCopy);
  for (const id of ids) {
    expect(strategies.pendingAiCopy).toContain(id);
    expect(strategies.cards[id], id).toBe('');
    expect(actions.cards[id], id).toBe('');
  }
});

it('publishes all 33 confirmed executable jinxes and retains the unavailable Zealot boundary', () => {
  const phase4Ids = new Set(roles.map(([id]) => id));
  const relevant = interactionDescriptions.filter(rule => rule.participants.some(id => phase4Ids.has(id as typeof roles[number][0])));
  expect(relevant).toHaveLength(34);
  expect(new Set(relevant.map(rule => [...rule.participants].sort().join('/'))).size).toBe(34);
  for (const rule of relevant) {
    expect(rule, rule.id).toMatchObject({ support: rule.id === 'legion-zealot' ? 'unsupported' : 'automatic', source: { checkedAt: '2026-12-09' } });
  }
  expect(getInteractionDescription('legion-zealot')).toMatchObject({ participants: ['legion', 'zealot'], support: 'unsupported' });
});
