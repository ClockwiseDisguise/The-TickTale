import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterHooks } from './hooks.js';

export const SETUP_RULES = [
  'one-evil-townsfolk',
  'demon-neighbor',
  'no-evil-characters',
  'replace-minions-with-self',
  'majority-self',
] as const;

export type SetupRule = (typeof SETUP_RULES)[number];

export interface SetupModifier {
  /** 数组表示宿主必须明确选择其一；any 表示外来者数量任意。 */
  readonly outsiderDelta?: number | readonly number[] | 'any';
  readonly minionDelta?: number;
  /** 必须在场的真实角色，复用已有类别名额，不新增座位。 */
  readonly extraRoles?: readonly RoleId[];
  readonly rules?: readonly SetupRule[];
}

export interface CharacterPlugin {
  readonly id: RoleId;
  readonly team: Team;
  /** 常规夜晚的行动值；没有夜晚行动的角色不写这个字段。 */
  readonly order?: number;
  readonly firstNightOrder?: number;
  /**
   * "即使你已死亡"的夜晚行动资格（Architecture.md §4）。
   *
   * 默认不写：玩家死了就不参加夜晚管线 —— 入夜前已死的不进表，入夜后、
   * 轮到自己之前死掉的条目由调度器跳过（显式 `insert` 的条目同样如此）。
   * 声明为 true 的角色照常被排进表、照常执行。
   */
  readonly actsWhileDead?: boolean;
  readonly hooks: CharacterHooks;
  readonly setup?: SetupModifier;
}
