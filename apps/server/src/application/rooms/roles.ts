import type { RoleDto } from '@ticktale/protocol';
import type { CharacterRegistry } from '@ticktale/core';
import type { RoomScript } from '@ticktale/room';
import { characterName, troubleBrewingCatalogue } from '@ticktale/characters';
const ICONS: Record<string, string> = { 'fortune-teller': 'Fortuneteller', 'scarlet-woman': 'Scarletwoman', 'no-dashii': 'Nodashii' };
export function roleCatalogue(registry: CharacterRegistry): RoleDto[] {
  const roles = new Map(troubleBrewingCatalogue.map(role => [role.id, role]));
  for (const role of registry.all()) {
    if (['townsfolk', 'outsider', 'minion', 'demon'].includes(role.team) && !roles.has(role.id)) {
      roles.set(role.id, { id: role.id, name: characterName(role.id) ?? role.id, team: role.team });
    }
  }
  return [...roles.values()].map(role => ({ id: role.id, name: role.name, team: role.team as RoleDto['team'],
    icon: ICONS[role.id] ?? role.id[0]!.toUpperCase() + role.id.slice(1), enabled: registry.has(role.id) }));
}
export function standardScript(registry: CharacterRegistry): RoomScript {
  return { id: 'trouble-brewing', name: '暗流涌动', roles: registry.all().filter(role => ['townsfolk', 'outsider', 'minion', 'demon'].includes(role.team)).map(role => role.id), minPlayers: 5, maxPlayers: 15 };
}
