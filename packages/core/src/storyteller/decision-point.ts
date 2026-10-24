import type { Alignment } from '../domain/alignment.js';
import type { Role } from '../domain/role.js';
import type { RegistrationOption } from '../perception/query-context.js';
import type { PlayerRef } from '../perception/player-ref.js';

export interface QuestionSchema<TResult> { // 自由问题答案的校验接口，只要求 parse(value): TResult（可兼容 Zod）
  parse(value: unknown): TResult;
}

/** 说书人要选择的玩家数量范围 */
export interface PlayerCountRange {
  readonly min: number;
  readonly max: number;
}

export interface ChoosePlayerQuestion { // 说书人选择min~max名玩家，返回 PlayerRef
  readonly type: 'choosePlayer';
  readonly prompt: string;
  readonly candidates: readonly PlayerRef[];
  readonly count: PlayerCountRange;
}

export interface ChooseAlignmentQuestion { // 说书人选择阵营，返回 Alignment
  readonly type: 'chooseAlignment';
  readonly prompt: string;
}

export interface ChooseRoleQuestion { // 说书人从候选角色中选一个，返回 Role
  readonly type: 'chooseRole';
  readonly prompt: string;
  readonly candidates: readonly Role[];
}

export interface RegisterPlayerQuestion { //裁定某玩家登记为什么角色/阵营，返回 RegistrationOption
  readonly type: 'registerPlayer';
  readonly prompt: string;
  readonly player: PlayerRef;
  readonly allowed: readonly RegistrationOption[];
}

export interface FreeformQuestion<TResult> { // 自定义问题，答案类型由 schema 推导
  readonly type: 'freeform';
  readonly prompt: string;
  readonly schema: QuestionSchema<TResult>;
}

export type StorytellerQuestion = // 上述五种问题的可辨识联合（type 字段区分）
  | ChoosePlayerQuestion
  | ChooseAlignmentQuestion
  | ChooseRoleQuestion
  | RegisterPlayerQuestion
  | FreeformQuestion<unknown>;

export type StorytellerAnswer<TQuestion extends StorytellerQuestion> = // 条件类型，根据问题类型自动推导答案类型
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

export interface StorytellerDecider { // 插件侧说书人接口，decide() 有两个重载：freeform 直接推导 TResult，其余问题经 StorytellerAnswer 推导
  decide<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
  decide<TQuestion extends StorytellerQuestion>(
    question: TQuestion,
  ): Promise<StorytellerAnswer<TQuestion>>;
}
