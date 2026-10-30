import type { LiveRoleDto } from '@ticktale/protocol';
import { troubleBrewingCatalogue } from '@ticktale/characters';

/** Static catalog only: unimplemented roles may be bluffs, never game seats. */
export const ENABLED_ROLES = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'] as const;
const ICONS: Record<string, string> = { 'fortune-teller': 'Fortuneteller', 'scarlet-woman': 'Scarletwoman' };
export const LIVE_ROLES: LiveRoleDto[] = troubleBrewingCatalogue.map(role => ({
  id: role.id, name: role.name, team: role.team as LiveRoleDto['team'],
  icon: ICONS[role.id] ?? role.id[0]!.toUpperCase() + role.id.slice(1), enabled: (ENABLED_ROLES as readonly string[]).includes(role.id),
}));
