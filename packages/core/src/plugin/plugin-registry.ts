import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterPlugin } from './character-plugin.js';

/**
 * 每个插件在声明的地方留着自己的私有状态类型；注册表把它擦掉了，
 * 因为宿主是拿一堆各不相同的插件混着用的。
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
