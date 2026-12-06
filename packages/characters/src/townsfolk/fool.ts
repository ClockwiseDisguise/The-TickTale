import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

/**
 * 弄臣在其他保护结算之后才消耗免死。醉毒时首次将要死亡也会消耗；
 * 穿透死亡由宿主跳过本钩子，死亡预览只询问无副作用的保护判词。
 */
export const fool = defineCharacter('fool', '弄臣', {
  team: 'townsfolk',
  hooks: {
    passive: { deathPreview: (ctx, intent) => intent.target.seat === ctx.self.seat && ctx.self.alive && !impaired(ctx) && (ctx.state.usesRemaining?.fool ?? 1) > 0 },
    onWillDeath: async ctx => {
      if (!ctx.self.alive || (ctx.state.usesRemaining?.fool ?? 1) <= 0) return false;
      return ctx.action.run('survival', async () => {
        await ctx.update(draft => {
          draft.state.usesRemaining = { ...draft.state.usesRemaining, fool: 0 };
        });
        ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
        const prevented = !impaired(ctx);
        ctx.action.resolve({
          outcome: prevented ? 'effective' : 'ineffective',
          ...(!prevented ? { reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' } : {}),
          targetSeat: ctx.self.seat,
        });
        return prevented;
      });
    },
  },
});
