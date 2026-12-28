import type { Alignment, Team } from '../domain/alignment.js';
import type { Role, RoleId } from '../domain/role.js';
import type { JsonValue } from '../domain/json.js';
export type { JsonValue } from '../domain/json.js';
import type { RegistrationOption, RegistrationQuery, RegisteredIdentity } from '../registration/registration-context.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { GameInformation } from '../journal/index.js';
import type { ActionPresentationRef, ChoicePresentation } from '../action/presentation.js';

export interface QuestionSchema<TResult> { // 自定义问题的答案校验器：只要有 parse(value) 返回 TResult 就行（Zod 也符合）
  parse(value: unknown): TResult;
}

/** 说书人要选择的玩家数量范围 */
export interface PlayerCountRange {
  readonly min: number;
  readonly max: number;
  /** Omit for a continuous range. Optional fixed-size picks allow zero or the full count. */
  readonly allowedCounts?: readonly number[];
}

export function allowsPlayerCount(range: PlayerCountRange, count: number): boolean {
  return count >= range.min && count <= range.max && (range.allowedCounts?.includes(count) ?? true);
}

export function validPlayerCountRange({ min, max, allowedCounts }: PlayerCountRange): boolean {
  return min <= max && (allowedCounts === undefined || (
    allowedCounts.includes(min) && allowedCounts.includes(max) && new Set(allowedCounts).size === allowedCounts.length
    && allowedCounts.every(count => Number.isSafeInteger(count) && count >= min && count <= max)
  ));
}

/** 展示来源，不参与决策授权；宿主从上下文身份填入。 */
export interface QuestionSource {
  readonly systemId?: string;
  readonly presentation?: ActionPresentationRef;
  /** Original ability read; actorSeat/roleId still describe the responding plugin. */
  readonly registrationQuery?: RegistrationQuery;
  readonly actorSeat?: number;
  readonly roleId?: RoleId;
}

/** Safe to project to the chooser. Identifies no granting role or seat. */
export interface PlayerChoiceOrigin extends ChoicePresentation {
  readonly grantedByOther?: true;
  /** This choice must remain with its player, including after a timeout. */
  readonly playerOnly?: true;
  readonly reselect?: true;
}

export interface ChoosePlayerQuestion extends QuestionSource, PlayerChoiceOrigin { // 让说书人从候选中挑 min～max 个玩家，返回 PlayerRef 数组
  readonly type: 'choosePlayer';
  readonly pairedRoles?: readonly Role[];
  readonly atLeastOneOf?: readonly number[];
  /** One fixed role per row. The last seat may be implied by elimination. */
  readonly fixedRoles?: readonly string[];
  readonly roleAssignments?: readonly { readonly seat: number; readonly roles: readonly string[] }[];
  readonly prompt: string;
  readonly candidates: readonly PlayerRef[];
  readonly requiredSeats?: readonly number[];
  readonly count: PlayerCountRange;
}

export interface ChooseAlignmentQuestion extends QuestionSource { // 让说书人定个阵营，返回 Alignment
  readonly type: 'chooseAlignment';
  readonly prompt: string;
}

export interface ChooseRoleQuestion extends QuestionSource, PlayerChoiceOrigin { // 让说书人从候选角色里挑一个，返回 Role
  readonly type: 'chooseRole';
  readonly optional?: boolean;
  readonly roleSets?: readonly { readonly roles: readonly string[]; readonly count: number }[];
  readonly prompt: string;
  readonly candidates: readonly Role[];
}

export interface RegisterPlayerQuestion extends QuestionSource { // 让说书人裁定"这个玩家该登记成什么角色/阵营"，返回 RegistrationOption
  readonly type: 'registerPlayer';
  readonly prompt: string;
  readonly player: PlayerRef;
  /**
   * 说书人可选的登记结果。答案必须是其中某一条的逐维子集（答案出现的每个
   * 维度都要在那条选项里出现且相等）；`allowed` 非空时不能给空答案，
   * 为空表示插件不设限。
   */
  readonly allowed: readonly RegistrationOption[];
}

/** 只描述可选择的组合；不标记两人中谁是实际命中者。 */
export interface PairInformationForm {
  readonly type: 'pairInformation';
  readonly pairs: readonly { readonly first: number; readonly second: number; readonly roles: readonly string[] }[];
  readonly allowNone: boolean;
  readonly noneType?: string;
}

export interface BluffsForm {
  readonly type: 'bluffs';
  readonly roles: readonly { readonly id: string; readonly name: string; readonly team: string }[];
  readonly recipients?: readonly number[];
  readonly count: number;
}

export interface RecognitionForm {
  readonly type: 'recognition';
  readonly demons?: readonly PlayerRef[];
  readonly recipientSeats?: readonly number[];
  readonly audience: 'minions' | 'demon';
  readonly demon?: PlayerRef;
  readonly minions: readonly PlayerRef[];
  readonly marionetteSeats?: readonly number[];
}

/** Storyteller-only editor. Every field except the selected value stays fixed. */
export type InformationForm = {
  readonly type: 'information';
  readonly editable: boolean;
  readonly targets: readonly number[];
  readonly value: { readonly type: string; readonly [key: string]: JsonValue };
} & (
  | { readonly shape: 'number'; readonly field: 'count'; readonly min: number; readonly max: number }
  | { readonly shape: 'boolean'; readonly field: 'yes' }
  | { readonly shape: 'role'; readonly field: 'role'; readonly roles: readonly string[] }
  | { readonly shape: 'choice'; readonly choices: readonly GameInformation[] }
  | { readonly shape: 'none' }
);
export interface DreamerInformationForm {
  readonly type: 'dreamerInformation';
  readonly targetSeat: number;
  readonly goodRoles: readonly string[];
  readonly evilRoles: readonly string[];
  readonly pairs: readonly { readonly goodRole: string; readonly evilRole: string }[];
}
export interface SavantInformationForm {
  readonly type: 'savantInformation';
  readonly truthPolicy: 'oneTrue' | 'bothFalse' | 'unrestricted';
}
export interface ArtistInformationForm {
  readonly type: 'artistInformation';
  readonly question: string;
  readonly answers: readonly ('yes' | 'no' | 'unknown')[];
}
export interface MadnessForm {
  readonly type: 'madness';
  readonly player: PlayerRef;
  readonly role?: RoleId;
  /** Only the attached live utterance is evidence for this decision. */
  readonly immediate?: true;
  readonly evidence: string;
}
export interface GrimoireSeat {
  readonly seat: number;
  readonly role: string | null;
  readonly alignment: 'good' | 'evil' | null;
  readonly alive: boolean;
  readonly drunk: boolean;
  readonly poisoned: boolean;
  readonly perceivedRole: string | null;
  readonly deadVoteAvailable: boolean;
}
export interface GrimoireForm {
  readonly type: 'grimoire';
  readonly editable: boolean;
  readonly players: readonly GrimoireSeat[];
  readonly roles: readonly string[];
  readonly perceivedRoles: readonly string[];
  readonly perceptionRoles?: Readonly<Record<string, readonly string[]>>;
}
export interface ConfirmationForm { readonly type: 'confirmation' }
export interface BooleanRulingForm { readonly type: 'booleanRuling'; readonly yesLabel: string; readonly noLabel: string }
export interface SubjectiveInformationForm {
  readonly type: 'subjectiveInformation';
  readonly references: readonly GameInformation[];
  readonly messages?: readonly GameInformation[];
  readonly policy: 'truthful' | 'unrestricted' | 'false';
  readonly defaultReference?: GameInformation;
}
export interface FishermanForm {
  readonly type: 'fishermanAdvice';
  readonly alignment: 'good' | 'evil';
  readonly truthPolicy: 'helpful' | 'unhelpful' | 'unrestricted';
  readonly maxLength: 4096;
}
export interface RoleListInformationForm {
  readonly type: 'roleListInformation';
  readonly allowedRoleIds: readonly string[];
  readonly minCount: number;
  readonly maxCount: number;
  readonly value: Extract<GameInformation, { type: 'outsiderRoles' | 'fangshiRoles' }>;
}
export interface InformationOption {
  readonly id: string;
  readonly message: GameInformation;
  readonly registrationVariantIds: readonly string[];
}
export interface InformationPlan {
  readonly id: string;
  readonly revision: number;
  readonly actionId: string;
  readonly options: readonly InformationOption[];
  readonly defaultOptionId?: string;
  readonly defaultVariantByOption: Readonly<Record<string, string>>;
}
export interface InformationPlanAnswer {
  readonly planId: string;
  readonly revision: number;
  readonly optionId: string;
  readonly registrationVariantId?: string;
}
export interface InformationPlanForm {
  readonly type: 'informationPlan';
  readonly plan: InformationPlan;
  readonly registrationVariants: readonly { readonly id: string; readonly changes: readonly {
    readonly queryId?: string; readonly purpose?: RegistrationQuery['purpose'];
    readonly targetSeat: number; readonly reading: 'role' | 'team' | 'alignment'; readonly role: string; readonly team: Team; readonly alignment: Alignment;
  }[] }[];
}
export interface InformationPlanFilterForm {
  readonly type: 'informationPlanFilter';
  readonly planId: string;
  readonly revision: number;
  readonly queryId: string;
  readonly targetSeat: number;
  readonly reading: 'role' | 'team' | 'alignment';
  readonly candidates: readonly RegisteredIdentity[];
}
export interface PlayerRoleForm {
  readonly type: 'playerRole';
  readonly candidates: readonly PlayerRef[];
  readonly roles: readonly Role[];
}

/** A private multi-select. Returning the current selection keeps existing instances. */
export interface AbilitySetForm {
  readonly type: 'abilitySet';
  readonly allowedRoleIds: readonly RoleId[];
  readonly selected: readonly RoleId[];
}

export type QuestionForm = AbilitySetForm | PlayerRoleForm | PairInformationForm | BluffsForm | RecognitionForm | InformationForm | ConfirmationForm | GrimoireForm
  | DreamerInformationForm | SavantInformationForm | ArtistInformationForm | MadnessForm | BooleanRulingForm
  | SubjectiveInformationForm | FishermanForm | RoleListInformationForm | InformationPlanForm | InformationPlanFilterForm;

export interface FreeformQuestion<TResult> extends QuestionSource { // 自己出题，答案类型由 schema 推出来
  readonly type: 'freeform';
  readonly prompt: string;
  readonly schema: QuestionSchema<TResult>;
  readonly form?: QuestionForm;
  /** Human editor for a plain string answer. The freeform schema still validates every provider. */
  readonly textInput?: {
    readonly label: string;
    readonly maxLength: number;
    readonly multiline: boolean;
    readonly submitLabel: string;
  };
  /** 说书人参考信息；只能随说书人投影下发。 */
  readonly reference?: JsonValue;
}

export type StorytellerQuestion = // 上面五种问题的联合类型，靠 type 字段区分是哪种
  | ChoosePlayerQuestion
  | ChooseAlignmentQuestion
  | ChooseRoleQuestion
  | RegisterPlayerQuestion
  | FreeformQuestion<unknown>;

export type StorytellerAnswer<TQuestion extends StorytellerQuestion> = // 条件类型：问的是什么问题，就自动推出答案是什么类型
  TQuestion extends ChoosePlayerQuestion
    ? readonly PlayerRef[]
    : TQuestion extends ChooseAlignmentQuestion
      ? Alignment
      : TQuestion extends ChooseRoleQuestion
        ? Role
        : TQuestion extends RegisterPlayerQuestion
          ? RegistrationOption
          : TQuestion extends FreeformQuestion<infer TResult>
            ? TResult
            : never;

export interface StorytellerDecider { // 插件这边问说书人的口子。decide() 有两个重载：自定义问题直接推出 TResult，其他问题交给 StorytellerAnswer 推
  decide<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
  decide<TQuestion extends StorytellerQuestion>(
    question: TQuestion,
  ): Promise<StorytellerAnswer<TQuestion>>;
}
