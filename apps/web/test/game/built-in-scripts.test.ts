import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { scriptFeasibility } from '@ticktale/core';
import { publicRoleAssetId } from '@ticktale/content/roles';
import { SCRIPTS } from '../../src/shared/roles/catalog';

const registry = createOfficialRegistry();

it.each(SCRIPTS)('can seat the advertised player counts with the registered roles in $name', preset => {
  const roles = preset.roles.map(publicRoleAssetId);
  expect(new Set(roles).size).toBe(roles.length);
  expect(roles.filter(id => !registry.has(id))).toEqual([]);
  const { players, requirementGaps } = scriptFeasibility({ ...preset, roles }, registry);
  expect(requirementGaps).toEqual([]);
  expect(players.filter(row => row.players >= preset.minPlayers && row.players <= preset.maxPlayers && !row.playable)).toEqual([]);
});
