import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterHooks } from './hooks.js';
import type { CharacterRegistry } from './plugin-registry.js';

export const SETUP_RULES = [
  'one-evil-townsfolk',
  'demon-neighbor',
  'no-evil-characters',
  'replace-minions-with-self',
  'majority-self',
  'replace-good-with-self',
] as const;

export type SetupRule = (typeof SETUP_RULES)[number];

/**
 * 准备期值选择的候选视图：剧本、当前座位预设与注册表。
 *
 * 座位表允许不完整，供说书人在大厅逐座配置时预览候选；校验时由内核传入
 * 完整座位表。`candidates` 只读这份快照，不产生决策、不修改状态。
 */
export interface SetupCandidateView {
  readonly scriptRoles: readonly RoleId[];
  readonly seats: readonly { readonly seat: number; readonly role: RoleId }[];
  readonly registry: CharacterRegistry;
}

/** 角色在准备阶段需要说书人（或随机分发）给出的一个值。 */
export interface SetupRequirement {
  readonly optional?: true;
  /** 稳定键，按座位存进 `choices`，例如酒鬼的 `'disguise'`。 */
  readonly id: string;
  readonly kind: 'role' | 'seat';
  readonly applies?: (view: SetupCandidateView) => boolean;
  readonly prompt: string;
  /** 同步纯函数；返回空数组表示当前配置下无解。 */
  readonly candidates: (view: SetupCandidateView) => readonly RoleId[];
  /** 只在新建牌袋时提供的子集。既有对局仍按完整候选校验和回放。 */
  readonly preparationCandidates?: (view: SetupCandidateView) => readonly RoleId[];
}

/** 编辑器与随机发牌使用同一份准备选项，校验已有选择时兼容旧对局。 */
export function setupRequirements(role: RoleId, view: SetupCandidateView, mode: 'prepare' | 'validate' = 'prepare'): readonly SetupRequirement[] {
  const declared = view.registry.get(role)?.setup?.requirements;
  if (!Array.isArray(declared)) return [];
  return declared.flatMap(requirement => {
    if (requirement.applies && !requirement.applies(view)) return [];
    if (mode === 'validate' || !requirement.preparationCandidates) return [requirement];
    const candidates = requirement.preparationCandidates(view);
    if (requirement.optional && !candidates.length) return [];
    return [{ ...requirement, candidates: () => candidates }];
  });
}

export interface SetupModifier {
  /** 初始角色可在入夜后、排程前初始化被动效果，或由自己的首夜行动初始化。
   * 两者发牌时都只调用 onDealIdentity。中途换角仍通过 onSetup 获得能力。 */
  readonly initialization?: 'beforeFirstNight' | 'firstNight';
  /** Start with no seated Demon; the released slot returns to Townsfolk. */
  readonly noStartingDemon?: true;
  /** A no-Demon bag explicitly postpones demon-neighbor placement until its Demon exists. */
  readonly deferDemonNeighbor?: true;
  /** A setup-only ability carried by the storyteller rather than a player seat. */
  readonly virtual?: true;
  /** Deal good seats first and allocate base minions before ordinary setup. */
  readonly deferredMinionSetup?: true;
  readonly dynamic?: (view: SetupCandidateView, choices: Readonly<Record<string, RoleId>>) => Pick<SetupModifier, 'extraRoles' | 'outsiderDelta' | 'noStartingDemon' | 'deferDemonNeighbor'>;
  readonly maxInstances?: number;
  readonly seatTopology?: 'evil-contiguous-demon-interior';
  /** 数组表示宿主必须明确选择其一；any 表示外来者数量任意。 */
  readonly outsiderDelta?: number | readonly number[] | 'any';
  readonly minionDelta?: number;
  /** 必须在场的真实角色，复用已有类别名额，不新增座位。 */
  readonly extraRoles?: readonly RoleId[];
  readonly rules?: readonly SetupRule[];
  /** 准备期值选择；每个 id 在同一角色内唯一。 */
  readonly requirements?: readonly SetupRequirement[];
}

export type ProvidedAbilityView = Pick<import('./plugin-context.js').PluginContext, 'character' | 'state' | 'players' | 'self' | 'ability'>;

export interface CharacterPlugin {
  readonly tableRules?: import('./table-abilities.js').TableRules;
  /** Private storyteller-held grants follow the game's night order. Their source may
   * narrow legal targets or the script seen by the granted ability. */
  readonly storytellerGrants?: {
    readonly allowTarget?: (ability: RoleId, target: RoleId) => boolean;
    readonly allowScriptRole?: (ability: RoleId, role: RoleId, team: Team) => boolean;
  };
  /** A grantor can expose the inputs and results of a borrowed ability without revealing which ability it is. */
  readonly maskGrants?: import('./grant-mask.js').GrantMask;
  /** Keep only the winCondition constraint callable after this ability is silenced. */
  readonly winConditionWhileInactive?: true;
  /** Additional categories this character can register as without changing its role. */
  readonly registrationTeams?: readonly Team[];
  /** Pure eligibility check for private information delivered to this carrier. */
  readonly informationReception?: (ctx: import('./plugin-context.js').PluginContext, message: import('../journal/index.js').GameInformation) => boolean;
  readonly recognition?: import('../system/recognition.js').CharacterRecognition;
  readonly providedAbilities?: (ctx: ProvidedAbilityView) => readonly RoleId[];
  /** Use the recipient's communicated identity for private information presentation. */
  readonly concealedInformationSource?: true;
  readonly grimoire?: import('./grimoire.js').CharacterGrimoire;
  readonly dayAbilities?: import('../day/ability-types.js').CharacterDayAbilities;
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
