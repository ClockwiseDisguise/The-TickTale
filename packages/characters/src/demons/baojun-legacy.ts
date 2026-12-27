import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

export const baojunLegacy = defineCharacter('baojunlegacy', '暴君（旧版）', {
  team: 'demon', order: 195,
  hooks: {
    onNight: ctx => ctx.action.run('kill', async () => {
      const previous = new Set(ctx.history.deaths
        .filter(d => d.phase === 'night' && d.day === ctx.clock.dayNumber - 1)
        .map(d => d.seat)).size;
      const candidates = ctx.players.map(playerRef);
      const chosen = previous === 0
        ? await ctx.choose.players({ candidates, count: 2, minCount: 1, prompt: '暴君（旧版）：按攻击顺序选择一人或两人' })
        : await ctx.choose.players({ candidates, count: previous === 1 ? 2 : 1, optional: true,
            prompt: previous === 1 ? '暴君（旧版）：按攻击顺序选择两人，或不攻击' : '暴君（旧版）：选择一人，或不攻击' }) ?? [];
      const targets = chosen.map(p => p.seat);
      ctx.attack.record({ kind: 'attack', targets });
      await confirmAction(ctx, { action: 'kill', targets, impaired: impaired(ctx), ...(targets.length ? {} : { outcome: 'passed' }) });
      if (!chosen.length) return ctx.action.resolve({ outcome: 'passed' });
      for (const target of chosen) {
        if (impaired(ctx) || !ctx.ability.active) {
          return ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat });
        }
        const result = await ctx.kill(target, { tags: ['demon-ability'] });
        ctx.action.resolve({ outcome: result.actuallyDied.length ? 'effective' : 'noChange', targetSeat: target.seat });
        if (chosen.length > 1 && target === chosen[0] && await ctx.checkWin()) break;
      }
    }),
  },
});
