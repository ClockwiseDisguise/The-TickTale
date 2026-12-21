import { defineCharacter } from '../define-character.js';
import { actualDayUse, knowledgeWindow, publicDeclarationStages } from '../ability/day-knowledge.js';
import { planInformation } from '../ability/information-plan.js';

export const yishi = defineCharacter('yishi', '驿使', {
  team:'townsfolk', order:308,
  dayAbilities:{
    declarations:[{ id:'yishi', stages:publicDeclarationStages, quota:{key:'yishi',limit:1},
      matches: claim => claim.type === 'custom' && claim.tag === 'yishi',
      validate: (claim, _exists, script) => {
        if (claim.type !== 'custom' || !claim.text || script && !script.includes(claim.text)) throw new Error('请选择剧本内的角色');
      },
    }],
    actual: (ctx,id) => id === 'yishi' ? actualDayUse(ctx, ctx.state.gotYes && ctx.state.gotNo ? 0 : 1) : undefined,
    project: view => {
      const { since, epoch } = knowledgeWindow(view);
      const answers = new Set(since.flatMap(({event}) => event.type === 'information.received'
        && event.recipientSeat === view.seat && event.actualMessage.type === 'yishiAnswer' ? [event.actualMessage.yes] : []));
      const usedToday = since.some(({event,day}) => day === view.day && event.type === 'public.claim' && event.seat === view.seat
        && event.claim.type === 'custom' && event.claim.tag === 'yishi');
      const remaining = usedToday || answers.size >= 2 ? 0 : 1;
      return {remaining,abilities:[{role:'yishi',epoch,remaining,usedToday}]};
    },
  },
  hooks:{
    onPublicClaim: async (ctx, { player, claim }) => {
      if (player.seat !== ctx.self.seat || claim.type !== 'custom' || claim.tag !== 'yishi' || !claim.text
        || (ctx.state.gotYes && ctx.state.gotNo) || !ctx.scriptRoles.some(r => r.id === claim.text)) return;
      const role = claim.text;
      let yes = false;
      for (const p of ctx.players) if ((await ctx.registration.identity(p, 'role', 'selectedRole')).role === role) { yes = true; break; }
      await ctx.update(d => { d.state.statement = {role,yes,day:ctx.clock.dayNumber}; });
    },
    onNight: async ctx => {
      const saved = ctx.state.statement as {role:string;yes:boolean;day:number} | undefined;
      if (!saved || saved.day !== ctx.clock.dayNumber || !ctx.self.alive || !ctx.ability.active) return;
      await ctx.action.run('information', async () => {
        const messages = [true,false].map(yes => ({type:'yishiAnswer' as const,role:saved.role,yes}));
        const sent = await planInformation(ctx, {prompt:'驿使：声明时该角色是否在场？',reads:[], messages,
          evaluate: () => messages.filter(m => m.yes === saved.yes)});
        if (sent.type !== 'yishiAnswer') return;
        await ctx.update(d => {
          d.state[sent.yes ? 'gotYes' : 'gotNo'] = true;
          delete d.state.statement;
        });
        if (ctx.state.gotYes && ctx.state.gotNo) ctx.action.rule({type:'rule.applied',rule:'abilityConsumed'});
      });
    },
    onAbilityLost: async (ctx,e) => {
      if (e.reason === 'roleChange') await ctx.update(d => { delete d.state.statement; delete d.state.gotYes; delete d.state.gotNo; });
    },
  },
});
