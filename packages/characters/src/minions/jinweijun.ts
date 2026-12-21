import { adjudicateMadness } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';

export const jinweijun = defineCharacter('jinweijun', '禁卫军', {
  team: 'minion',
  hooks: {
    suggestMadnessReview: text => /求死|(?:我|自己).{0,12}(?:死|处决|上票|上刀|出局)|(?:处决|刀|杀|票|出|投).{0,3}我/u.test(text),
    onImmediateMadness: async (ctx, { player, evidence, current }) => {
      if (!player.alive || !evidence.trim() || !current()) return;
      return adjudicateMadness(ctx, player, evidence, undefined, {
        current,
        prompt: `禁卫军 · ${player.seat} 号刚才是否认真向其他玩家表达自己想死？仅凭本次言论决定是否立即处决。转述、玩笑、已改口求生或证据不足时放过。`,
      });
    },
  },
});
