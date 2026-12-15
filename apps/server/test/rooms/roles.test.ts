import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { allRoleDescriptions } from '@ticktale/content/roles';
import { roleCatalogue, standardScript } from '../../src/application/rooms/roles.js';

it('exposes every implemented role under the same canonical ID used by setup and runtime', () => {
  const registry = createOfficialRegistry();
  const catalogue = roleCatalogue(registry);
  const byIcon = new Map(allRoleDescriptions.map(role => [role.id, role]));
  expect(catalogue.filter(role => role.enabled && !byIcon.has(role.icon)).map(role => role.id)).toEqual([]);
  for (const role of catalogue.filter(item => item.enabled)) {
    expect(byIcon.get(role.icon)).toMatchObject({ name: role.name, category: role.team });
  }
  expect(catalogue.find(role => role.id === 'pukka')).toMatchObject({ name: '普卡', enabled: true, team: 'demon' });
  for (const role of registry.all()) {
    expect(catalogue.find(candidate => candidate.id === role.id)).toMatchObject({ enabled: true, team: role.team });
    expect(standardScript(registry).roles).toContain(role.id);
  }
});
