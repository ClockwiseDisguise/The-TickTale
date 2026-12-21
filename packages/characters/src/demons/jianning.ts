import type { NightContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { snvDemonKill } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';

type Revenge = { night:number; seat:number };
async function resolve(ctx: NightContext) {
  const night = ctx.nightNumber;
  const eligible = ctx.ability.active && ctx.self.alive && !impaired(ctx) && ctx.state.disqualified !== night;
  await ctx.update(d => {
    d.state.resolvedNight = night;
    if (!eligible) d.state.disqualified = night;
  });
  // Every dead Minion answers separately. A resulting death may append another entry.
  while (ctx.ability.active && ctx.self.alive) {
    const pending = ((ctx.state.revenge as readonly Revenge[] | undefined) ?? []).filter(r => r.night === night);
    const row = pending.shift();
    if (!row) return;
    await ctx.update(d => { d.state.revenge = pending; });
    const chooser = ctx.players.find(p => p.seat === row.seat);
    if (!chooser || !eligible || impaired(ctx)) continue;
    await ctx.action.run('revenge', async () => {
      const target = await ctx.chooseFor(playerRef(chooser)).player({
        choiceContext:'奸佞', prompt:'奸佞：你死亡了。选择一名玩家，若其为善良则死亡。',
        candidates:ctx.players.map(playerRef), onChosenWhen:() => true,
      });
      const good = (await ctx.registration.identity(target,'alignment','selectedRole')).alignment === 'good';
      await confirmAction(ctx,{action:'kill',actorSeat:row.seat,targets:[target.seat],good,impaired:impaired(ctx)});
      if (!good || impaired(ctx) || !ctx.ability.active) {
        ctx.action.resolve({outcome:'ineffective',targetSeat:target.seat});
        return;
      }
      const result = await ctx.kill(target,{delegatedAttack:true,sourceSeat:row.seat});
      ctx.action.resolve({outcome:result.actuallyDied.length ? 'effective':'noChange',targetSeat:target.seat});
    });
    if (await ctx.checkWin()) return;
  }
}

export const jianning = defineCharacter('jianning','奸佞',{
  team:'demon',order:198,
  hooks:{
    onNight:ctx => snvDemonKill(ctx,'奸佞'),
    onNightResolve:resolve,
    onOtherDeath:async (ctx,e) => {
      if (e.deceasedIdentity?.team !== 'minion' || !ctx.ability.active || impaired(ctx) || !ctx.self.alive) return;
      const night = ctx.clock.nightNumber;
      const previous = (ctx.state.revenge as readonly Revenge[]|undefined) ?? [];
      await ctx.update(d => { d.state.revenge = [...previous.filter(r=>r.night === night).map(r=>({...r})),{night,seat:e.player.seat}]; });
      if (e.phase === 'night' && (ctx.state.resolvedNight === night || night === 1))
        ctx.night.insert(resolve,{order:198, ifPassed:'immediate'});
    },
    onAbilityLost:async ctx => {
      await ctx.update(d => { delete d.state.revenge; delete d.state.resolvedNight; delete d.state.disqualified; });
    },
  },
});
