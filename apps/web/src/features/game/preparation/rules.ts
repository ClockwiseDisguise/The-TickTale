import { createCharacterRegistry, officialCharacters } from '@ticktale/characters';
import type { CharacterRegistry } from '@ticktale/core';
import type { RoleDto } from '@ticktale/protocol';
export * from '@ticktale/protocol/preparation';

/** Use the real character declarations and core validator, never a second copy
 * of Baron/Drunk rules. No runtime hooks are executed by this editor. */
export function preparationRegistry(roles: readonly RoleDto[]): CharacterRegistry {
  const enabled = new Set(roles.filter(role => role.enabled).map(role => role.id));
  return createCharacterRegistry(officialCharacters.filter(role => enabled.has(role.id)));
}
