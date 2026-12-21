import { playerRef, informationRef, originalChoice } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import type { GameInformation, PluginContext, } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
/** 守鸦人看到的信息：所选玩家的角色。 */
export type ChosenPlayerRoleInfo = Extract<GameInformation, {
  type: 'playerRole';
}>;
/**
* 只在夜晚死亡时被唤醒：白天处决 / 说书人白天直接下刀都不触发。目标可以
* 是任意玩家（含自己与死者），角色取登记结果。
*
* 死亡触发钩子拿到真实状态：醉/毒时仍会被要求选择，
* 本插件经信息助手显式请求说书人的假话。
*/
async function learnRole(ctx: PluginContext): Promise<void> {
  return ctx.action.run('deathInformation', async () => {
    const target = await ctx.choose.player({
      prompt: '守鸦人：选择一名玩家，你会得知他的角色',
      candidates: ctx.players.map(playerRef),
    });
    await planInformation(ctx, { prompt: '守鸦人：选择告知所选玩家的角色',
      reads: [{ player: target, reading: 'role', purpose: 'selectedRole' }],
      messages: ctx.scriptRoles.map(role => ({ type: 'playerRole', player: informationRef(originalChoice(ctx, target)), role: role.id })),
      evaluate: identities => [{ type: 'playerRole', player: informationRef(originalChoice(ctx, target)), role: identities.get(target.seat)!.role }],
      consideredSeats: [target.seat] });
  });
}
/**
* 守鸦人：如果你在夜晚死亡，你会被唤醒并得知一名玩家的角色。
*
* 行动值取自文档表（230），但死亡触发不走夜晚管线，所以没有 `onNight`；
* 契约允许只有时段没有钩子。
*/
export const ravenkeeper = defineCharacter('ravenkeeper', '守鸦人', {
  team: 'townsfolk',
  order: 230,
  hooks: {
    onDeathRevealed: async (ctx, event) => {
      if (event.phase === 'night') await learnRole({...ctx,ability:{...ctx.ability, mode:'simulated', impaired:true}});
    },
    onDeath: async (ctx, event) => {if (event.phase === 'night') await learnRole(ctx);},
    onAbilityTriggered: async (ctx, event) => {if (event.kind === 'nightBenefit') await learnRole(ctx);},
  },
});
