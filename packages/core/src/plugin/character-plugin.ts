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
  /** 常规夜晚的行动值；没有夜晚行动的角色不写这个字段。 */
  readonly order?: number;
  readonly firstNightOrder?: number;
  readonly hooks: CharacterHooks<TState>;
  readonly setup?: SetupModifier;
}
