import { impaired } from '../ability/ability.js';
import type { DeathEvent, PluginContext, WinCheckEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
const SAINT_EXECUTED = 'saintExecuted';
/**
* 只有死于处决才落败：夜杀、说书人下刀都带别的 tag。
* “真的死了”也由这里保证 —— 被和平主义者一类阻止的处决不会走到 `onDeath`。
*/
async function recordExecutionDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  await ctx.update(draft => {
    delete draft.state[SAINT_EXECUTED];
  });
  if (!impaired(ctx) && event.tags.includes('execution')) {
    await ctx.update(draft => {
      draft.state[SAINT_EXECUTED] = true;
    });
  }
}
/**
* 圣徒：如果你死于处决，你的阵营落败。
*
* 只看 `execution` 检查点：处决结算完、死亡管道已经跑过 `onDeath`，这是
* 角色文本写明的检测时机（DemandDesign/06）。其他检查点返回 null，避免
* 在主谋式推迟之后反复改写已经结束的那次判定。
*
* 死者照常被询问；本插件显式检查醉/毒状态，失效时不记下处决败局。
*/
function saintVerdict(ctx: PluginContext, event: WinCheckEvent): {
  winner: 'good' | 'evil';
  reason: string;
} | null {
  if (impaired(ctx) || event.trigger !== 'execution' || ctx.state[SAINT_EXECUTED] !== true) {
    return null;
  }
  return {
    winner: ctx.self.alignment === 'good' ? 'evil' : 'good',
    reason: 'saint-executed',
  };
}
/** 圣徒：死于处决时，你的阵营落败。 */
export const saint = defineCharacter('saint', '圣徒', {
  team: 'outsider',
  dayAbilities: {
    preview: ctx => [`圣徒 ${ctx.self.seat}号：真实阵营为${ctx.self.alignment === 'good' ? '善良' : '邪恶'}；${
      ctx.ability.mode === 'simulated' ? '模拟能力，本次不会触发圣徒落败。' : impaired(ctx) ? '能力受醉毒影响，本次不会触发圣徒落败。' : '若因处决实际死亡且能力有效，其真实阵营落败；处决未死不会触发。'}`],
  },
  hooks: {
    onDeath: recordExecutionDeath,
    onAbilityLost: async (ctx, event) => {
      // 死亡时必须留着给胜负判定读；换掉角色才不该继承这面旗。
      if (event.reason === 'roleChange') {
        await ctx.update(draft => {
          delete draft.state[SAINT_EXECUTED];
        });
      }
    },
    winClaim: saintVerdict,
  },
});
