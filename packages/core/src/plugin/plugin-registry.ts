import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterPlugin } from './character-plugin.js';

export interface CharacterRegistry {
  readonly interactions?: import('../interactions/types.js').InteractionRegistry;
  register(plugin: CharacterPlugin): void;
  get(id: RoleId): CharacterPlugin | undefined;
  has(id: RoleId): boolean;
  all(): readonly CharacterPlugin[];
  byTeam(team: Team): readonly CharacterPlugin[];
  byActionValue(firstNight: boolean): readonly CharacterPlugin[];
}
