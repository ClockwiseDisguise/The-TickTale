import { STORYTELLER_SEAT } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { applyPlagueDoctorGrantJinx } from '../interactions/plague-doctor/grant-policy.js';

export const plagueDoctor = defineCharacter('plaguedoctor', '瘟疫医生', {
  team: 'outsider', order: 236,
  hooks: {
    onDeath: async ctx => {
      if (impaired(ctx)) return;
      const candidates = ctx.scriptRoles.filter(r => r.team === 'minion');
      if (!candidates.length) return;
      const chosen = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '瘟疫医生死亡：说书人获得一个爪牙能力（可以已在场）', candidates: candidates.map(r => ({ ...r, name: r.id })) });
      if (impaired(ctx)) return;
      if (!await applyPlagueDoctorGrantJinx(ctx, chosen.id)) {
        await ctx.grantAbility!({ seat: STORYTELLER_SEAT, role: chosen.id, impairmentMode: 'none', persistAfterGranterDeath: true });
      }
    },
  },
});
