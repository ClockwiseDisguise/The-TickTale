import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { neighbours } from '../ability/huadeng-circle.js';

async function misfortune(ctx: NightContext) {
  if (ctx.state.unluckyNight !== ctx.nightNumber) return;
  await ctx.update(d => { delete d.state.unluckyNight; });
  const candidates = neighbours(ctx, ctx.self.seat).map(playerRef);
  if (!candidates.length || !ctx.ability.active || impaired(ctx)) return;
  await ctx.action.run('kill', async () => {
    const [target] = await ctx.storyteller.decide({type:'choosePlayer',count:{min:0,max:1},candidates,
      prompt:'煞星死亡。可令一名邻近的存活玩家死亡，或不选择。'});
    if (!target) { ctx.action.resolve({outcome:'passed'}); return; }
    const result = await ctx.kill(target);
    ctx.action.resolve({outcome:result.actuallyDied.length ? 'effective' : 'noChange',targetSeat:target.seat});
  });
}

export const shaxing = defineCharacter('shaxing', '煞星', {
  team:'outsider', order:220, actsWhileDead:true,
  hooks:{
    onDeath: async (ctx,event) => {
      if (impaired(ctx)) return;
      await ctx.update(d => { d.state.unluckyNight = ctx.clock.nightNumber; });
      if (event.phase === 'night') ctx.night.insert(misfortune, {order:220, ifPassed:'immediate'});
    },
    onNight: misfortune,
    onAbilityLost: async (ctx,e) => {
      if (e.reason === 'roleChange') await ctx.update(d => { delete d.state.unluckyNight; });
    },
  },
});
