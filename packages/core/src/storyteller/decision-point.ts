import type { Alignment } from '../domain/alignment.js';
import type { Role } from '../domain/role.js';
import type { RegistrationOption } from '../perception/query-context.js';
import type { PlayerRef } from '../perception/player-ref.js';

export interface QuestionSchema<TResult> { // 自定义问题的答案校验器：只要有 parse(value) 返回 TResult 就行（Zod 也符合）
  parse(value: unknown): TResult;
}

/** 说书人要选择的玩家数量范围 */
export interface PlayerCountRange {
  readonly min: number;
  readonly max: number;
}

export interface ChoosePlayerQuestion { // 让说书人从候选中挑 min～max 个玩家，返回 PlayerRef 数组
  readonly type: 'choosePlayer';
  readonly prompt: string;
  readonly candidates: readonly PlayerRef[];
  readonly count: PlayerCountRange;
}

export interface ChooseAlignmentQuestion { // 让说书人定个阵营，返回 Alignment
  readonly type: 'chooseAlignment';
  readonly prompt: string;
}

export interface ChooseRoleQuestion { // 让说书人从候选角色里挑一个，返回 Role
  readonly type: 'chooseRole';
  readonly prompt: string;
  readonly candidates: readonly Role[];
}

export interface RegisterPlayerQuestion { // 让说书人裁定"这个玩家该登记成什么角色/阵营"，返回 RegistrationOption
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

export interface FreeformQuestion<TResult> { // 自己出题，答案类型由 schema 推出来
  readonly type: 'freeform';
  readonly prompt: string;
  readonly schema: QuestionSchema<TResult>;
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
