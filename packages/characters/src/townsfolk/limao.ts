import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { exchange, exchangeOnDeath, isGoodCharacter, markPrince } from '../ability/limao.js';

export const limao = defineCharacter('limao','狸猫',{
  team:'townsfolk',order:76,
  hooks:{
    onNight:ctx => ctx.action.run('prince',async () => {
      const chosen = await ctx.choose.player({prompt:'狸猫：选择一名玩家。若他是善良角色且今晚被邪恶角色杀死，你们交换角色。',candidates:ctx.players.map(playerRef)});
      const player = ctx.players.find(p => p.seat === chosen.seat);
      const valid = player && isGoodCharacter(player.team) && ctx.ability.active && !impaired(ctx);
      await markPrince(ctx,valid ? chosen.seat : undefined);
      ctx.action.resolve({outcome:valid?'scheduled':'noChange',targetSeat:chosen.seat});
    }),
    onAfterDeathReactions:async (ctx,event) => {
      if (exchangeOnDeath(ctx,event)?.instance === ctx.ability.instanceId) await exchange(ctx,event.player);
    },
    onAbilityTriggered:async (ctx,event) => {
      if (event.kind === 'nightBenefit' && event.target) await exchange(ctx,event.target);
    },
    onRoleChanged:async (ctx,event) => {
      if (isGoodCharacter(ctx.character(event.after)!.team)) return;
      const marker = ctx.gameFlags.get('limao.prince.'+ctx.self.seat) as {seat:number}|undefined;
      if (marker?.seat === event.player.seat) await markPrince(ctx);
    },
    onDawn:ctx => markPrince(ctx), onAbilityLost:ctx => markPrince(ctx),
  },
});
