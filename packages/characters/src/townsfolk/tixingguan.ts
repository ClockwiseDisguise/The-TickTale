import { defineCharacter } from '../define-character.js';
import { STORYTELLER_SEAT } from '@ticktale/core';
import { planInformation } from '../ability/information-plan.js';

export const tixingguan = defineCharacter('tixingguan', '提刑官', {
  team: 'townsfolk', order: 256,
  hooks: {
    onNominationAccepted: async (ctx, {nominator,nominee}) => {
      if (nominee.seat === STORYTELLER_SEAT || nominator.seat !== ctx.self.seat || ctx.state.inspected || !ctx.self.alive) return;
      const { role, team } = await ctx.registration.identity(nominee, 'role', 'nominationTrigger');
      await ctx.update(d => {
        d.state.inspected = true;
        d.state.inspection = { seat:nominee.seat, day:ctx.clock.dayNumber, role, demon:team === 'demon' };
      });
    },
    onNight: async ctx => {
      const row = ctx.state.inspection as {seat:number;day:number;role:string;demon:boolean} | undefined;
      if (!row || row.day !== ctx.clock.dayNumber) return;
      await ctx.action.run('information', async () => {
        const pool = ctx.scriptRoles;
        const messages = pool.map(r => ({type:'tixingguanRole' as const,role:r.id}));
        const truthful = messages.filter((m,i) => row.demon
          ? pool[i]!.team === 'townsfolk' || pool[i]!.team === 'outsider' : m.role === row.role);
        await planInformation(ctx, { reads:[], messages, evaluate:() => truthful,
          prompt: row.demon ? '提刑官首次提名的是恶魔。请按善良角色登记并告知。' : '提刑官：告知首次提名时的角色。',
          consideredSeats:[row.seat], referenceDetails:{ nomination:row } });
        await ctx.update(d => { delete d.state.inspection; });
        ctx.action.rule({ type:'rule.applied',rule:'abilityConsumed' });
      });
    },
    onAbilityLost: async (ctx,e) => {
      await ctx.update(d => { delete d.state.inspection; if (e.reason === 'roleChange') delete d.state.inspected; });
    },
  },
});
