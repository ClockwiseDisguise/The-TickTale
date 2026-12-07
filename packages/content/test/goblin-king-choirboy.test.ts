import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

describe('Goblin, King and Choirboy content', () => {
  it.each([
    ['goblin', '哥布林', 'minion', 3631],
    ['king', '国王', 'townsfolk', 3562],
    ['choirboy', '唱诗男孩', 'townsfolk', 3577],
  ] as const)('publishes %s through the catalogue and cited repository knowledge', async (id, name, category, revisionId) => {
    expect(canonicalRoleIds).toContain(id);
    expect(publicRoleDescription(id)).toMatchObject({ name, category });
    const rules = await readFull(KNOWLEDGE_VERSION, id, 'rules');
    expect(rules).toMatchObject({ status: 'available', source: { origin: 'repository', revisionId } });
    expect(rules?.source.url).toContain(`&oldid=${revisionId}`);
    expect(rules?.paragraphs.length).toBeGreaterThan(0);
    const advice = await readFull(KNOWLEDGE_VERSION, id, 'play');
    expect(advice?.status).toBe('available');
  });

  it('explains the Goblin claim window without certifying a claimant or requiring death', async () => {
    const rules = await readFull(KNOWLEDGE_VERSION, 'goblin', 'rules');
    const text = rules?.paragraphs.map(row => row.text).join(' ') ?? '';
    expect(text).toMatch(/被提名.*投票开始前/);
    expect(text).toContain('当天');
    expect(text).toMatch(/处决.*不必死亡/);
    expect(text).toMatch(/任何玩家.*宣称/);
    expect(text).toMatch(/宣称.*不能.*确认.*身份/);
  });

  it('keeps the King threshold inclusive and the learned value a living role', async () => {
    expect(publicRoleDescription('king')?.text).toContain('大于或等于');
    const rules = await readFull(KNOWLEDGE_VERSION, 'king', 'rules');
    const text = rules?.paragraphs.map(row => row.text).join(' ') ?? '';
    expect(text).toContain('结算时');
    expect(text).toContain('角色');
    expect(text).toContain('重复');
    expect(text).toMatch(/恶魔.*得知.*国王/);
  });

  it('limits Choirboy information to a King actually killed by the Demon ability', async () => {
    const rules = await readFull(KNOWLEDGE_VERSION, 'choirboy', 'rules');
    const text = rules?.paragraphs.map(row => row.text).join(' ') ?? '';
    expect(text).toMatch(/恶魔.*能力.*杀死.*国王/);
    expect(text).toContain('处决');
    expect(text).toContain('爪牙');
    expect(text).toMatch(/未死亡.*不触发/);
    expect(text).toMatch(/不.*得知.*国王.*谁/);
    expect(publicRoleDescription('choirboy')?.text).toContain('[+国王]');
  });

  it('loads three strategies and only the Goblin public action through the content release', async () => {
    const strategies = await loadRoleStrategies(['goblin', 'king', 'choirboy']);
    for (const id of ['goblin', 'king', 'choirboy']) {
      expect(strategies.cards[id]).toContain('【本席真牌打法】');
      expect(strategies.cards[id]).toContain('【假跳冒充此牌】');
    }
    expect(strategies.cards.king).toContain('kingRole');
    expect(strategies.cards.king).toContain('kingKnown');
    expect(strategies.cards.choirboy).toContain('choirboyDemon');
    const actions = await loadRoleActions(canonicalRoleIds);
    expect(actions.cards.goblin).toContain('publicClaim');
    expect(actions.cards.goblin).toContain("tag:'goblin'");
    expect(actions.cards.king).toBeUndefined();
    expect(actions.cards.choirboy).toBeUndefined();
  });
});
