import {defineCharacter} from '../define-character.js';
import {impaired} from '../ability/ability.js';

export const psychopath = defineCharacter('psychopath', '精神病患者', {
  team: 'minion',
  dayAbilities: {declarations: [{id: 'psychopath', matches: claim => claim.type === 'custom' && claim.tag === 'psychopath',
    reviewEffect: async (ctx, claim) => {
      if (claim.type !== 'custom' || impaired(ctx)) return;
      const target = ctx.players.find(player => player.seat === Number(claim.text));
      if (!target?.alive) return;
      const preview = await ctx.preview.death(target);
      if (preview.protected) return preview.reasons.some(reason => reason.sourceSeat === target.seat)
        ? '目标会凭自身能力免于死亡。' : '目标受到保护，本次不会死亡。';
    },
    allowDead: true, stages: ['chat'], quota: {key: 'psychopath', limit: 1}, validate: (claim, exists) => {
      if (claim.type !== 'custom' || !/^\d+$/.test(claim.text ?? '') || !exists(Number(claim.text))) throw new Error('精神病患者：必须选择一名玩家');
    }}],
    actual: (ctx, id) => {
      if (id !== 'psychopath') return;
      const remaining = ctx.state.psychopathUsedDay === ctx.clock.dayNumber ? 0 : 1;
      return { remaining, eligible: ctx.ability.active && remaining > 0 };
    },
  },
  hooks: {
    onPublicClaim: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || event.claim.type !== 'custom' || event.claim.tag !== 'psychopath'
        || !ctx.ability.active || ctx.state.psychopathUsedDay === ctx.clock.dayNumber) return;
      await ctx.update(d => { d.state.psychopathUsedDay = ctx.clock.dayNumber; });
      if (impaired(ctx)) return;
      const target = ctx.players.find(p => p.seat === Number(event.claim.type === 'custom' ? event.claim.text : undefined));
      if (!target) return;
      await ctx.action.run('publicKill', async () => {
        // Publish with the declaration at the day checkpoint so the player
        // journal cannot release a death before the action that caused it.
        await ctx.kill(target);
      });
    },
    onBeforeExecutionDeath: async (ctx, event) => {
      if (ctx.self.role === 'guhuoniao' && ctx.interactions.informationPrerequisite('guhuoniao.psychopath')) return;
      if (event.player.seat !== ctx.self.seat || !event.player.alive || !ctx.ability.active || impaired(ctx)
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
