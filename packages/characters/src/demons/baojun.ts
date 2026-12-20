import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

export const baojun = defineCharacter('baojun', '暴君', {
  team: 'demon', order: 194,
  hooks: {
    onNight: ctx => ctx.action.run('kill', async () => {
      const bonus = ctx.state.baojunBonus === ctx.nightNumber;
      const candidates = ctx.players.map(playerRef);
      const chosen = bonus ? await ctx.choose.players({
        prompt: '暴君：按攻击顺序选择至多两人，也可不攻击', candidates, count: 2, minCount: 0,
      }) : [await ctx.choose.player({ prompt: '暴君：选择一名玩家攻击', candidates })];
      const targets = chosen.map(p => p.seat);
      ctx.attack.record({ kind: 'attack', targets });
      await confirmAction(ctx, { action: 'kill', targets, impaired: impaired(ctx), ...(targets.length ? {} : { outcome: 'passed' }) });
      if (!chosen.length) { ctx.action.resolve({ outcome: 'passed' }); return; }
      for (const target of chosen) {
        if (impaired(ctx) || !ctx.ability.active) {
          ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat });
          break;
        }
        const circle = [...ctx.players].sort((a, b) => a.seat - b.seat);
        const at = circle.findIndex(p => p.seat === target.seat);
        const adjacent = [-1, 1].some(d => circle[(at + d + circle.length) % circle.length]!.team === 'minion');
        const result = await ctx.kill(target, { tags: ['demon-ability'] });
        const killed = result.actuallyDied.some(p => p.seat === target.seat);
        if (killed && adjacent && ctx.ability.active) await ctx.update(d => { d.state.baojunBonus = ctx.nightNumber + 1; });
        ctx.action.resolve({ outcome: killed ? 'effective' : 'noChange', targetSeat: target.seat });
        if (chosen.length > 1 && target === chosen[0] && await ctx.checkWin()) break;
      }
    }),
    onAbilityLost: async ctx => { await ctx.update(d => { delete d.state.baojunBonus; }); },
  },
});
