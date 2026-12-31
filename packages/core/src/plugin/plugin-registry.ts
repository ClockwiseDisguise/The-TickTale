import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterPlugin } from './character-plugin.js';

export interface CharacterRegistry {
  /** Public additions are addressable by id, never part of the script or ability pool. */
  readonly tableCharacters?: readonly CharacterPlugin[];
  readonly systemAbilities?: readonly import('../system/system-ability.js').SystemAbility[];
  readonly interactions?: import('../interactions/types.js').InteractionRegistry;
  register(plugin: CharacterPlugin): void;
  get(id: RoleId): CharacterPlugin | undefined;
  has(id: RoleId): boolean;
  all(): readonly CharacterPlugin[];
  byTeam(team: Team): readonly CharacterPlugin[];
  byActionValue(firstNight: boolean): readonly CharacterPlugin[];
}
