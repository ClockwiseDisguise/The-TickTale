import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterHooks } from './hooks.js';
import type { PluginState } from './plugin-state.js';

export interface SetupModifier {
  readonly outsiderDelta?: number;
  readonly minionDelta?: number;
  readonly extraRoles?: readonly RoleId[];
}

export interface CharacterPlugin<TState extends PluginState = PluginState> {
  readonly id: RoleId;
  readonly team: Team;
  /** Regular-night action value; omitted for characters without one. */
  readonly order?: number;
  readonly firstNightOrder?: number;
  readonly hooks: CharacterHooks<TState>;
  readonly setup?: SetupModifier;
}
