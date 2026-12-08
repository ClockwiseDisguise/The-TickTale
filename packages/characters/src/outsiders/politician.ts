import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { politicianVizierIdentity, politicianVizierOptions } from '../interactions/politician/vizier.js';

export const politician = defineCharacter('politician', '政客', {
  team: 'outsider', actsWhileDead: true,
  hooks: {
    onIdentityRegistration: politicianVizierIdentity,
    onIdentityRegistrationOptions: politicianVizierOptions,
    onFinalVerdict: async (ctx, verdict) => {
      if (!ctx.ability.active || impaired(ctx) || ctx.self.alignment === verdict.winner
        || !ctx.players.some(player => player.seat === ctx.self.seat)) return verdict;
      const responsible = await ctx.storyteller.decide({
        type: 'freeform',
        prompt: `政客 ${ctx.self.seat} 号是否是导致其阵营失败的首要责任者？请回答 true 或 false。`,
        schema: { parse(value: unknown) {
          if (typeof value !== 'boolean') throw new Error('responsibility requires an explicit boolean ruling');
          return value;
        } },
      });
      let won = false;
      if (responsible) {
        await ctx.changeAlignment(ctx.self, verdict.winner);
        won = ctx.self.alignment === verdict.winner;
        if (won) await ctx.inform({ type: 'alignment', alignment: ctx.self.alignment });
      }
      return { ...verdict, playerVerdicts: { ...verdict.playerVerdicts, [ctx.self.seat]: won ? 'win' : 'lose' } };
    },
  },
});
