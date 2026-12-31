import type { NominationEvent, NominationResponse, PluginContext, } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired } from '../ability/ability.js';
import { actualDayUse, knowledgeWindow, publiclyAliveAt } from '../ability/day-knowledge.js';

const ABILITY = 'virgin';
function isSpent(ctx: PluginContext): boolean {
  return (ctx.state.usesRemaining?.[ABILITY] ?? 1) <= 0;
}
async function spend(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    draft.state.usesRemaining = {
      ...draft.state.usesRemaining, [ABILITY]: 0
    };
  });
}
/**
* 只有首次被提名才可能触发；提名者按登记结果判断是否镇民。标记在判断前
* 落账 —— "首次"已经发生，即使提名者不是镇民或能力醉/毒，也不再有下一次。
*
* 处决交给宿主：返回 `immediateExecution`，由提名命令跳过投票、按标准
* 处决流程结算并关闭当日提名。不要在插件里自己 `kill` —— 那样既不会发
* `execution` 事件/公开死讯，也没人负责把白天收尾（`endDay`）。
*/
async function executeTownsfolkNominator(ctx: PluginContext, event: NominationEvent): Promise<NominationResponse | void> {
  if (event.nominee.seat !== ctx.self.seat || isSpent(ctx))
    return;
  return ctx.action.run('nomination', async () => {
    await spend(ctx);
    ctx.action.rule({
      type: 'rule.applied', rule: 'abilityConsumed'
    });
    if (event.nominator.seat === 0) return;
    if (impaired(ctx)) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: event.nominator.seat
      });
      return;
    }
    const nominator = await ctx.registration.identity(event.nominator, 'team', 'nominationTrigger');
    if (nominator.team === 'townsfolk') {
      await confirmAction(ctx, { action: 'virgin-execution', targets: [event.nominator.seat], impaired: false });
      ctx.action.rule({
        type: 'rule.applied', rule: 'immediateExecution', targetSeat: event.nominator.seat
      });
      ctx.action.resolve({
        outcome: 'effective', targetSeat: event.nominator.seat
      });
      return {
        immediateExecution: event.nominator
      };
    }
    ctx.action.resolve({
      outcome: 'noChange', reason: 'notTownsfolk', targetSeat: event.nominator.seat
    });
  });
}
/** 贞洁者：首次被提名时，若提名者是镇民，他立刻被处决，当日提名随之关闭。 */
export const virgin = defineCharacter('virgin', '贞洁者', {
  team: 'townsfolk',
  dayAbilities: {
    actual: (ctx, id) => id === ABILITY ? actualDayUse(ctx, ctx.state.usesRemaining?.[ABILITY] ?? 1) : undefined,
    nominationReference: (ctx, event) => {
      const remaining = ctx.state.usesRemaining?.[ABILITY] ?? 1;
      const nominator = ctx.players.find(player => player.seat === event.nominator.seat);
      // Preview only a lost execution. Never query or commit a registration while accepting a nomination.
      const blockedExecution = remaining > 0 && ctx.self.alive && impaired(ctx) && nominator?.team === 'townsfolk';
      return { remaining, blockedExecution };
    },
    project: view => { const { since, entries } = knowledgeWindow(view); const used = since.some(entry => entry.event.type === 'nomination.made'
      && entry.event.nominee === view.seat && publiclyAliveAt(entries, view.seat, entry)); return { abilities: [], remaining: used ? 0 : 1 }; },
  },
  hooks: {
    onNomination: executeTownsfolkNominator,
  },
});
