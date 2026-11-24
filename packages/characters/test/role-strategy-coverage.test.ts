import { expect, it } from 'vitest';
import { loadRoleStrategies } from '@ticktale/content/role-strategies';
import { createOfficialRegistry } from '../src/registry.js';

it('ships exactly the official registry IDs and the perceived-unknown strategy', async () => {
  const ids = createOfficialRegistry().all().map(role => role.id);
  const { cards } = await loadRoleStrategies(ids);
  expect(Object.keys(cards).sort()).toEqual([...ids, 'unknown'].sort());
});
