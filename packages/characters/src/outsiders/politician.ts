import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { politicianVizierIdentity, politicianVizierOptions } from '../interactions/politician/vizier.js';

export const politician = defineCharacter('politician', '政客', {
  team: 'outsider', actsWhileDead: true,
  hooks: {
    onIdentityRegistration: politicianVizierIdentity,
    onIdentityRegistrationOptions: politicianVizierOptions,
    onFinalVerdict: async (ctx, verdict) => {
      if (!ctx.ability.active || impaired(ctx) || ctx.self.alignment === verdict.winner
        || !ctx.players.some(player => player.seat === ctx.self.seat)) return verdict;
      if (!ctx.interactions.allowsAlignmentChange(ctx.self, verdict.winner)) {
        return { ...verdict, playerVerdicts: { ...verdict.playerVerdicts, [ctx.self.seat]: 'lose' } };
      }
      const responsible = await ctx.storyteller.decide(booleanRuling(
        `${ctx.self.seat}号政客是导致自己阵营失败的主要原因吗？`, '是主要原因', '不是主要原因'));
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
