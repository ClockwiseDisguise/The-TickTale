import type { LearnOptions, LearnQuery } from '../plugin/plugin-context.js';
import type { StorytellerDecider } from '../storyteller/decision-point.js';

/**
 * 请说书人为一位醉/毒玩家编一条假信息的请求（Architecture.md §7/§9）。
 */
export interface PlausibleLieRequest {
  /** 被糊弄的玩家 —— 身上带着醉/毒的那位 —— 的座位号。 */
  readonly seat: number;

  /**
   * 能力本来说出的真信息。假信息要与它同形状、接得上话，否则玩家一眼
   * 就看出能力"没干活"（Architecture.md §8"与醉酒/中毒的关系"第 2 条：
   * 假信息同样必须满足登记约束）。内容层面的"像样"，是说书人的本事，
   * core 只约束形状。
   */
  readonly truth: LearnQuery;
  readonly deception?: LearnOptions['deception'];
}

/**
 * 说书人服务的接口，唯一定义处（ProjectStructure.md `core/ports`）。
 *
 * 实现在 `packages/storyteller`：人类（决策界面等待输入）、AI（LLM 生成）、
 * 脚本（预设答案）三种适配器各自实现它，core 不含任何实现。引擎拼
 * `PluginContext` 时把它接上，`ctx.storyteller` 即此接口。
 *
 * 引擎接线（已由 `engine/context.ts` 落地）：`decide` 翻译成 `DecisionGateway` 的
 * 决策点（kind `'storyteller'`，答案门槛按问题形状挂）；
 * `generatePlausibleLie` 同样走网关的自由格式决策点，答案门槛挂
 * `storyteller/fake-info.ts` 的 `validateFakeInfo` —— 与
 * `ctx.storyteller.decide` 同一条等待管道（Architecture.md §9）。
 */
export interface Storyteller extends StorytellerDecider {
  /**
   * 为醉/毒玩家把一条真信息编成一条"听起来合理"的假信息。
   *
   * 只有状态修饰层（§7）在替换 `ctx.learn` 时调用它；插件自己的
   * `ctx.storyteller.decide` 是插件计算的输入，不在被替换之列。
   */
  generatePlausibleLie(request: PlausibleLieRequest): Promise<LearnQuery>;
}
