import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
export const lordOfTyphon = defineCharacter('lordoftyphon', '堤丰之首', { team: 'demon', firstNightOrder: 2, order: 174, setup: { minionDelta: 1, outsiderDelta: 'any', seatTopology: 'evil-contiguous-demon-interior' }, hooks: {
  onNight: async ctx => { if (!ctx.self.alive || !ctx.ability.active) return;
    await ctx.action.run('kill', async () => {
      const target = await ctx.choose.player({ prompt: '堤丰之首：选择一名玩家，他死亡', candidates: ctx.players.map(playerRef) });
      ctx.attack.record({ kind: 'attack', targets: [target.seat] });
      await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target) });
      if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active) return;
      await ctx.kill(target);
    });
  },
} });
