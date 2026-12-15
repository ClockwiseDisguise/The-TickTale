import {defineCharacter} from '../define-character.js';
import {impaired} from '../ability/ability.js';
import {actualDayUse} from '../ability/day-knowledge.js';

export const psychopath = defineCharacter('psychopath', '精神病患者', {
  team: 'minion',
  dayAbilities: {declarations: [{id: 'psychopath', matches: claim => claim.type === 'custom' && claim.tag === 'psychopath',
    stages: ['chat'], quota: {key: 'psychopath', limit: 1}, validate: (claim, exists) => {
      if (claim.type !== 'custom' || !/^\d+$/.test(claim.text ?? '') || !exists(Number(claim.text))) throw new Error('精神病患者：必须选择一名玩家');
    }}],
    actual: (ctx, id) => id === 'psychopath' ? actualDayUse(ctx, ctx.state.psychopathUsedDay === ctx.clock.dayNumber ? 0 : 1) : undefined,
  },
  hooks: {
    onPublicClaim: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || event.claim.type !== 'custom' || event.claim.tag !== 'psychopath'
        || !ctx.self.alive || !ctx.ability.active || ctx.state.psychopathUsedDay === ctx.clock.dayNumber) return;
      await ctx.update(d => { d.state.psychopathUsedDay = ctx.clock.dayNumber; });
      if (impaired(ctx)) return;
      const target = ctx.players.find(p => p.seat === Number(event.claim.type === 'custom' ? event.claim.text : undefined));
      if (!target) return;
      await ctx.action.run('publicKill', async () => {
        const result = await ctx.kill(target);
        for (const died of result.actuallyDied) await ctx.announceLife(died);
      });
    },
    onBeforeExecutionDeath: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || !ctx.ability.active || impaired(ctx)
        || ctx.demonHolder()?.seat === ctx.self.seat) return;
      const opponent = event.nominator?.seat === ctx.self.seat ? 0 : event.nominator?.seat ?? 0;
      const answers = await ctx.collectChoices({choiceContext: '猜拳', seats: [ctx.self.seat, opponent], mode: 'parallel', visibility: 'sealed',
        prompt: '处决对决：同时选择石头、剪刀或布', questionFor: () => ({type: 'option', options: [
          {id: 'rock', label: '石头'}, {id: 'scissors', label: '剪刀'}, {id: 'paper', label: '布'},
        ]})});
      const beats: Record<string, string> = {rock: 'scissors', scissors: 'paper', paper: 'rock'};
      const other = answers.get(opponent), own = answers.get(ctx.self.seat);
      if (typeof other !== 'string' || typeof own !== 'string' || beats[other] !== own) return {preventDeath: true};
    },
  },
});
