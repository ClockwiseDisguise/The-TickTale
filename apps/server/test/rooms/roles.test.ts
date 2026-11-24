import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { roleCatalogue, standardScript } from '../../src/application/rooms/roles.js';

it('exposes every implemented role under the same canonical ID used by setup and runtime', () => {
  const registry = createOfficialRegistry();
  const catalogue = roleCatalogue(registry);
  expect(catalogue.find(role => role.id === 'pukka')).toMatchObject({ name: '普卡', enabled: true, team: 'demon' });
  for (const role of registry.all()) {
    expect(catalogue.find(candidate => candidate.id === role.id)).toMatchObject({ enabled: true, team: role.team });
    expect(standardScript(registry).roles).toContain(role.id);
  }
});
