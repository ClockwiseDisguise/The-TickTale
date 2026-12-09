import { expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '../src/knowledge/full.js';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleActions } from '../src/role-actions.js';
import { loadRoleStrategies } from '../src/role-strategies.js';

it.each([['goblin', '哥布林', 'minion'], ['king', '国王', 'townsfolk'], ['choirboy', '唱诗男孩', 'townsfolk']])('retains %s catalogue and Chinese official Wiki sections', async (id, name, category) => {
  expect(publicRoleDescription(id!)).toMatchObject({ name, category });
  for (const section of ['rules', 'play'] as const) {
    const data = await readFull(KNOWLEDGE_VERSION, id!, section);
    expect(data?.status, `${id}/${section}`).toBe('available');
    expect(data?.paragraphs.length, `${id}/${section}`).toBeGreaterThan(0);
    expect(new URL(data!.source.url!).origin).toBe('https://clocktower-wiki.gstonegames.com');
  }
});

it('loads empty strategies and the existing Goblin action slot without adding passive actions', async () => {
  const strategies = await loadRoleStrategies(['goblin', 'king', 'choirboy']);
  for (const id of ['goblin', 'king', 'choirboy']) { expect(strategies.cards[id]).toBe(''); expect(strategies.pendingAiCopy).toContain(id); }
  const actions = await loadRoleActions(canonicalRoleIds);
  expect(actions.cards.goblin).toBe('');
  expect(actions.cards.king).toBeUndefined();
  expect(actions.cards.choirboy).toBeUndefined();
});
