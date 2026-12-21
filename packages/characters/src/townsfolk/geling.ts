import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { actualDayUse, knowledgeWindow, publicDeclarationStages } from '../ability/day-knowledge.js';

// 真假声明共用同一套题目、候选与公开回执。候选的生死只取已公布的状态。
async function performance(ctx: PluginContext): Promise<void> {
  const show = ctx.simulate('geling', ['publicPerformance']);
  const answers = await show.collectChoices({
    seats: ctx.players.map(p => p.seat), mode: 'parallel', visibility: 'public', timeoutMs: 60_000,
    choiceContext: '歌伶演出报名', prompt: `是否举手报名观看${ctx.self.seat}号的演出？死者也可以报名。`,
    questionFor: () => ({ type: 'option', options: [
      { id: 'attend', label: '举手报名' }, { id: 'skipShow', label: '不报名' },
    ] }),
  });
  const living = new Set(ctx.publiclyAlive);
  const candidates = [...answers].flatMap(([seat, answer]) => answer === 'attend' ? [{ seat, alive: living.has(seat) }] : []);
  const audience = candidates.length ? await show.choose.players({
    choiceContext: '歌伶选择观众', prompt: '从报名者中选择观众，可以不选。名单将向全场公布。',
    candidates, count: candidates.length, minCount: 0,
  }) : [];
  const seats = audience.map(p => p.seat);
  await ctx.announce(`${ctx.self.seat}号的演出观众：${seats.map(s => s + '号').join('、') || '无人'}。`,
    { key: 'geling.audience', seat: ctx.self.seat, value: seats });
  await ctx.triggerAbility(ctx.self, 'geling', { kind: 'performance', source: playerRef(ctx.self), data: seats });
}

export const geling = defineCharacter('geling', '歌伶', {
  team: 'townsfolk', order: 210,
  dayAbilities: {
    declarations: [{ id: 'geling', stages: publicDeclarationStages, quota: { key: 'geling', limit: 1 },
      matches: claim => claim.type === 'custom' && claim.tag === 'geling', perform: performance }],
    actual: (ctx, id) => id === 'geling' ? actualDayUse(ctx, ctx.state.usesRemaining?.geling ?? 1) : undefined,
    project: view => {
      const { since, epoch } = knowledgeWindow(view);
      const used = since.some(({ event }) => event.type === 'public.claim' && event.seat === view.seat
        && event.claim.type === 'custom' && event.claim.tag === 'geling');
      const remaining = used ? 0 : 1;
      return { remaining, abilities: [{ role: 'geling', epoch, remaining }] };
    },
  },
  hooks: {
    onAbilityTriggered: async (ctx, event) => {
      if (event.kind !== 'performance' || event.source.seat !== ctx.self.seat || !Array.isArray(event.data)
        || !ctx.self.alive || !ctx.ability.active || ctx.state.usesRemaining?.geling === 0) return;
      const seats = new Set(event.data);
      await ctx.action.run('performance', async () => {
        // 选定时锁定登记结果。观众之后换角不追溯，歌伶本人的醉毒则在当夜检查。
        let lethal = false;
        for (const player of ctx.players) {
          if (seats.has(player.seat) && (await ctx.registration.identity(player, 'team', 'selectedRole')).team === 'demon') {
            lethal = true;
            break;
          }
        }
        await ctx.update(draft => {
          draft.state.usesRemaining = { ...draft.state.usesRemaining, geling: 0 };
          if (lethal) draft.state.performanceDeathDay = ctx.clock.dayNumber;
        });
        ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
      });
    },
    onNight: async ctx => {
      if (ctx.state.performanceDeathDay !== ctx.clock.dayNumber || !ctx.self.alive || !ctx.ability.active) return;
      await ctx.action.run('death', async () => {
        await ctx.update(draft => { delete draft.state.performanceDeathDay; });
        if (impaired(ctx)) {
          ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired' });
          return;
        }
        const result = await ctx.kill(playerRef(ctx.self));
        ctx.action.resolve({ outcome: result.actuallyDied.some(p => p.seat === ctx.self.seat) ? 'effective' : 'noChange' });
      });
    },
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.performanceDeathDay; }); },
  },
});
