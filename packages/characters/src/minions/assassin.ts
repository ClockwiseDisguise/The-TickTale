import { confirmAction, impaired, impairmentCause, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

/** 刺客：除首夜外，每局一次选择任意玩家，穿透所有死亡保护。 */
export const assassin = defineCharacter('assassin', '刺客', {
  team: 'minion',
  order: 204,
  hooks: {
    onNight: async ctx => {
      if (!ctx.ability.active || (ctx.state.usesRemaining?.assassin ?? 1) <= 0) return;
      return ctx.action.run('assassinate', async () => {
        const impairedBeforeChoice = impaired(ctx);
        // 莽夫在选人后施加的醉酒不能覆盖本次刺杀原有的失效原因。
        const priorCause = impairedBeforeChoice ? impairmentCause(ctx) : undefined;
        const target = await ctx.choose.player({
          bypassRedirect: true,
          prompt: '刺客：选择一名玩家发动本局唯一一次刺杀，或留空保留能力',
          candidates: ctx.players.map(playerRef),
          optional: true,
        });
        if (!target) {
          await confirmAction(ctx, { action: 'assassinate', outcome: 'passed', targets: [] });
          ctx.action.resolve({ outcome: 'passed' });
          return;
        }
        // 莽夫被刺客选择时仍转变阵营并醉倒刺客，但无法挡住这一次穿透刺杀。
        const goonDrunkenness = !impairedBeforeChoice && ctx.self.status.drunk
          && ctx.players.find(player => player.seat === target.seat)?.role === 'goon';
        const blocked = () => impairedBeforeChoice || ctx.ability.mode === 'simulated' || ctx.self.status.poisoned
          || (ctx.self.status.drunk && !goonDrunkenness) || !ctx.ability.active;
        await confirmAction(ctx, {
          action: 'assassinate', targets: [target.seat], impaired: blocked(),
          ...await ctx.preview.death(target, { tags: ['pierce'] }),
        }, { impairment: priorCause });
        await ctx.update(draft => {
          draft.state.usesRemaining = { ...draft.state.usesRemaining, assassin: 0 };
        });
        ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
        if (blocked()) {
          ctx.action.resolve({ outcome: 'ineffective', reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired', targetSeat: target.seat });
          return;
        }
        const result = await ctx.kill(target, { tags: ['pierce'] });
        ctx.action.resolve({
          outcome: result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange',
          targetSeat: target.seat,
        });
      });
    },
  },
});
