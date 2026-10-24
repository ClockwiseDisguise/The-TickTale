import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterPlugin } from './character-plugin.js';

/**
 * Each plugin keeps its private state type at the declaration site; the
 * registry erases it because the host handles plugins heterogeneously.
 */
export type RegisteredCharacterPlugin = CharacterPlugin<any>;

export interface CharacterRegistry {
  register(plugin: RegisteredCharacterPlugin): void;
  get(id: RoleId): RegisteredCharacterPlugin | undefined;
  has(id: RoleId): boolean;
  all(): readonly RegisteredCharacterPlugin[];
  byTeam(team: Team): readonly RegisteredCharacterPlugin[];
  byActionValue(firstNight: boolean): readonly RegisteredCharacterPlugin[];
}
