import type { DeathOutcome } from '../death/death-outcome.js';
import type { Player } from '../domain/player.js';
import { hasMalady } from '../domain/status.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { KillOptions, LearnQuery, PluginContext, ProtectOptions } from '../plugin/plugin-context.js';
import { fakeStatusSchema, validateFakeInfo } from '../storyteller/fake-info.js';

/**
 * 状态修饰层（Architecture.md §7）：醉酒/中毒不是事件，是能力的"失真滤镜"。
 *
 * 拥有者身上带着醉/毒时，把他本来要拿到的上下文包一层再交出去 —— 插件
 * （能力代码）一个字都不用改，也完全不知道自己被糊弄了：
 *
 * - `learn` 被整个换成说书人编的假信息：真信息作为参照发给
 *   `ctx.storyteller.generatePlausibleLie`，编回来的假话过 `validateFakeInfo`
 *   门槛后才经真 `learn` 送达 —— 说书人不被问的唯一的办法，就是插件自己
 *   不调 `learn`（条件不满足就不问，§8 已拍板）。
 * - `query.status` 的最终答案换成说书人编的假值：应答链照常运转（登记层
 *   该说谎照旧说谎，包括查自己），其结果只作说书人的参照，问题开成
 *   自由格式决策点、答案过 `fakeStatusSchema` 门槛回来（§8 第 5 条已拍板）。
 * - `kill` / `protect` / `revive` 静默失效：不碰状态、不开决策点（成功反馈
 *   机械可造，§8 已拍板），插件拿到与成功一致的反馈 —— `kill` 返回"目标
 *   已死亡"的 `DeathOutcome`，`protect` / `revive` 正常 resolve。
 *
 * 其余一切原样透传：`perceive` / `truePerceive` / `trueStatus` 是插件内部
 * 计算的输入，普通醉/毒不在真值与登记通道上造假（拦截能力留给认知覆盖，
 * 酒鬼的妄想由后续任务维持）；`ctx.storyteller.decide` 是计算的输入不是
 * 对玩家的出口；`log` 不是能力输出而是行动记录；`choose` / `night` /
 * 病操作都不在此列。
 *
 * 醉酒与中毒没有机制差别 —— 同一套滤镜，唯一区别是施加者阵营，对包装
 * 透明。包装是普通对象展开，不是 Proxy：上下文都是纯数据对象，展开更
 * 直白，将来 `PluginContext` 新增的动词默认透传。
 *
 * 宿主在上下文构建器（引擎接缝）里插入这一层：夜晚上下文、死亡上下文、
 * 白天上下文同型同接。
 */
export function applyStatusModifiers<C extends PluginContext>(ctx: C, owner: Player): C {
  if (!hasMalady(owner, 'drunk') && !hasMalady(owner, 'poisoned')) {
    return ctx;
  }

  return {
    ...ctx,
    learn: async (info: LearnQuery) => {
      const fake = validateFakeInfo(
        await ctx.storyteller.generatePlausibleLie({ seat: owner.seat, truth: info }),
      );
      return ctx.learn(fake);
    },

    kill: async (target: PlayerRef, _options?: KillOptions): Promise<DeathOutcome> =>
      fakeSuccessfulKill(target),

    protect: async (_target: PlayerRef, _options?: ProtectOptions): Promise<void> => {},

    revive: async (_target: PlayerRef): Promise<void> => {},

    query: {
      ...ctx.query,
      status: async (target: PlayerRef) => {
        const reference = await ctx.query.status(target);
        return ctx.storyteller.decide({
          type: 'freeform',
          prompt: fakeStatusPrompt(owner.seat, target, reference),
          schema: fakeStatusSchema,
        });
      },
    },
  };
}

/**
 * 静默失效的 `kill` 交回来的"成功"结果：与真实管道对一次成功击杀的返回
 * 同形状 —— 目标在死亡时间线上、没有阻止者、没有连锁。
 */
function fakeSuccessfulKill(target: PlayerRef): DeathOutcome {
  return {
    actuallyDied: [{ seat: target.seat, alive: false }],
    preventedBy: [],
    chainTriggered: [],
  };
}

/**
 * 假状态问题的题面：说书人拿到谁在问、问的是谁、应答链给出的参照结果，
 * 据此编一条形状一致的假状态。
 */
function fakeStatusPrompt(askerSeat: number, target: PlayerRef, reference: unknown): string {
  return (
    `座位 ${askerSeat} 的能力醉/中毒了，正在查询座位 ${target.seat} 的状态。` +
    `应答链给出的参照结果：${JSON.stringify(reference)}。` +
    `请编一条形状一致（alive / drunk / poisoned 三个布尔值）的假状态回答他。`
  );
}
