import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

describe('Widow, Poppy Grower and Magician published content', () => {
  it.each([
    ['widow', '寡妇', 'minion', 3616],
    ['poppygrower', '罂粟种植者', 'townsfolk', 3550],
    ['magician', '魔术师', 'townsfolk', 3556],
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

  it('provides all three strategies and an action card only for Widow', async () => {
    const strategies = await loadRoleStrategies(['widow', 'poppygrower', 'magician']);
    for (const id of ['widow', 'poppygrower', 'magician']) {
      expect(strategies.cards[id]).toContain('【本席真牌打法】');
      expect(strategies.cards[id]).toContain('【假跳冒充此牌】');
    }
    const actions = await loadRoleActions(canonicalRoleIds);
    expect(actions.cards.widow).toContain('自己');
    expect(actions.cards.poppygrower).toBeUndefined();
    expect(actions.cards.magician).toBeUndefined();
    expect(actions).toMatchObject({ version: strategies.version, digest: strategies.digest, rulesSource: strategies.rulesSource });
  });

  it('explains poison lifecycles and separates death recognition from bluff information', async () => {
    const text = async (id: string) => (await readFull(KNOWLEDGE_VERSION, id, 'rules'))!.paragraphs.map(p => p.text).join(' ');
    expect(await text('widow')).toMatch(/醉毒.*暂停.*恢复/);
    expect(await text('widow')).toMatch(/自毒.*告知/);
    expect(await text('poppygrower')).toMatch(/醉毒.*死亡.*不.*互认/);
    expect(await text('poppygrower')).toContain('伪装');
    expect(await text('magician')).toMatch(/不.*真实角色.*阵营/);
  });
});
