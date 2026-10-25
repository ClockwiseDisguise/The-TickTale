import type { PlayerStatus } from '../domain/status.js';
import type { LearnQuery } from '../plugin/plugin-context.js';
import type { QuestionSchema } from './decision-point.js';

/** 说书人交回来的假信息 / 假状态值没过门槛时抛出。 */
export class FakeInfoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FakeInfoError';
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return typeof value;
}

/**
 * 假信息的形状门槛：说书人（AI / 人类）为醉/毒玩家编出来的东西，必须是
 * 一条像样的 `LearnQuery` —— 不然就把垃圾直接送进玩家的信息里了。
 *
 * 这里只约束 core 认识的形状（带 `type` 的对象）；"两名玩家之一是镇民"
 * 这类内容层面的登记约束，core 不认识信息语义，由说书人自己满足
 * （Architecture.md §8"与醉酒/中毒的关系"第 2 条）。
 *
 * 门槛的正式位置在引擎接线：`generatePlausibleLie` 翻译成网关决策点时，
 * `parse` 就挂这个函数，不合格的答案被打回重注入（Architecture.md §9）。
 * 状态修饰层（§7）在送达前再验一道兜底 —— 说书人实现绕开网关直接回答时，
 * 坏答案在这里变成响亮的错误，而不是送达玩家的"假话"。
 */
export function validateFakeInfo(value: unknown): LearnQuery {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new FakeInfoError(`fake info must be a LearnQuery object, got ${describe(value)}`);
  }
  const type = (value as { type?: unknown }).type;
  if (typeof type !== 'string' || type.length === 0) {
    throw new FakeInfoError(
      `fake info must carry a non-empty string "type", got ${describe(type)}`,
    );
  }
  return value as LearnQuery;
}

/**
 * 假状态值的答案门槛：醉/毒提问者 `query.status` 的答案被换成说书人编的
 * 假值（Architecture.md §8 第 5 条，已拍板），说书人以应答链的结果为参照，
 * 交回一条形状一致的 `{ alive, drunk, poisoned }`。
 *
 * 用作状态修饰层开出的自由格式问题的 `schema` —— 引擎接线会把自由格式
 * 问题的 `schema.parse` 直接挂到网关门槛上，所以这就是那道门。
 */
export const fakeStatusSchema: QuestionSchema<PlayerStatus> = {
  parse(value: unknown): PlayerStatus {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new FakeInfoError(`fake status must be a PlayerStatus object, got ${describe(value)}`);
    }
    const candidate = value as Record<string, unknown>;
    for (const key of ['alive', 'drunk', 'poisoned'] as const) {
      if (typeof candidate[key] !== 'boolean') {
        throw new FakeInfoError(`fake status field "${key}" must be a boolean`);
      }
    }
    for (const key of Object.keys(candidate)) {
      if (key !== 'alive' && key !== 'drunk' && key !== 'poisoned') {
        throw new FakeInfoError(`fake status has an unexpected field "${key}"`);
      }
    }
    return {
      alive: candidate.alive as boolean,
      drunk: candidate.drunk as boolean,
      poisoned: candidate.poisoned as boolean,
    };
  },
};
