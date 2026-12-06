import { expect, it } from 'vitest';
import { canonicalRoleIds, publicRoleDescription } from '../src/role-catalogue.js';
import { loadRoleStrategies } from '../src/role-strategies.js';
import { loadRoleActions } from '../src/role-actions.js';
const roles=['noble','steward','knight','shugenja','general','highpriestess','nightwatchman','fisherman','acrobat','farmer','snitch','fearmonger','xaan','ojo'];
it('publishes all fourteen A-group backend roles with strategies and current abilities',async()=>{
  for(const id of roles){expect(canonicalRoleIds).toContain(id);expect(publicRoleDescription(id)?.text).toBeTruthy();}
  const {cards}=await loadRoleStrategies(roles);
  for(const id of roles)expect(cards[id]).toContain('【本席真牌打法】');
  expect(publicRoleDescription('acrobat')?.category).toBe('townsfolk');
  const actions=(await loadRoleActions(canonicalRoleIds)).cards;
  for(const id of ['acrobat','nightwatchman','fisherman','fearmonger','ojo'])expect(actions[id]).toBeTruthy();
});
