import { expect, it } from 'vitest';
import { createOfficialRegistry } from '../src/registry.js';
import { officialInteractions } from '../src/interactions/index.js';
import { characterName } from '../src/define-character.js';

it('金戈铁马 V2.0 的 25 个角色可加载，只带入本剧本的两对相克', () => {
  const roles = [
    'fangshi', 'dianxiaoer', 'fortuneteller', 'chambermaid', 'yinluren', 'zhifu', 'daoshi', 'acrobat',
    'savant', 'bianlianshi', 'zhen', 'fisherman', 'bingbi', 'drunk', 'barber', 'shusheng', 'rulianshi',
    'summoner', 'huapi', 'assassin', 'baron', 'baojun', 'no-dashii', 'imp', 'pukka',
  ];
  const registry = createOfficialRegistry();
  expect(new Set(roles).size).toBe(25);
  expect(roles.every(id => registry.has(id) && characterName(id))).toBe(true);
  expect(['townsfolk','outsider','minion','demon'].map(team => roles.filter(r => registry.get(r)?.team === team).length))
    .toEqual([13,4,4,4]);
  expect(officialInteractions.forScript(roles).map(r => r.id).sort()).toEqual(['summoner-pukka','yinluren-chambermaid']);
});
