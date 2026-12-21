import type { DeathIntent, PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { rememberGuard } from '../ability/huadeng-circle.js';

type Patrol = {night:number;roles:string[];targets:number[]};
function protectedNow(ctx: PluginContext, intent: DeathIntent) {
  const record = ctx.state.patrol as Patrol | undefined;
  return ctx.clock.phase === 'night' && record?.night === ctx.clock.nightNumber
    && record.targets.includes(intent.target.seat) && ctx.ability.active && !impaired(ctx);
}

export const xuncha = defineCharacter('xuncha','巡察',{
  team:'townsfolk', order:78,
  hooks:{
    onNight:ctx => ctx.action.run('protect',async () => {
      const previous = ctx.state.patrol as Patrol | undefined;
      const excluded = previous?.night === ctx.nightNumber - 1 ? previous.roles : [];
      const good = ctx.scriptRoles.filter(r => (r.team === 'townsfolk' || r.team === 'outsider') && !excluded.includes(r.id));
      if (good.length < 2) { ctx.action.resolve({outcome:'noChange',reason:'targetIneligible'}); return; }
      const roles: string[] = [];
      const targets = new Set<number>();
      let both = true;
      for (const i of [1,2]) {
        const role = await ctx.choose.role({
          prompt:'巡察：请选择第'+i+'个善良角色，不能重复上夜选择', choiceContext:'巡察',choiceIndex:i,choiceTotal:2,
          candidates:good.filter(r => !roles.includes(r.id)).map(r => ({...r,name:characterName(r.id) ?? r.id})),
        });
        roles.push(role.id);
        const holders = ctx.players.filter(p => p.role === role.id && p.alive);
        if (!holders.length) both = false;
        await ctx.observeSelection?.(holders.map(playerRef));
        for (const p of holders) targets.add(p.seat);
      }
      const covered = both && !impaired(ctx) && ctx.ability.active ? [...targets] : [];
      await confirmAction(ctx,{action:'protect',roles,targets:covered,both,impaired:impaired(ctx)});
      await ctx.update(d => { d.state.patrol = {night:ctx.nightNumber,roles,targets:covered}; });
      await rememberGuard(ctx,covered);
      ctx.action.resolve({outcome:covered.length ? 'effective':'ineffective'});
    }),
    passive:{deathImmunity:protectedNow,deathPreview:protectedNow},
    onAbilityLost:async (ctx,event) => {
      if (event.reason === 'roleChange') await ctx.update(d => {delete d.state.patrol;});
    },
  },
});
