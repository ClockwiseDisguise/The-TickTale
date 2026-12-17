import { STORYTELLER_SEAT } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { applyPlagueDoctorGrantJinx } from '../interactions/plague-doctor/grant-policy.js';

export const plagueDoctor = defineCharacter('plaguedoctor', '瘟疫医生', {
  team: 'outsider', order: 236,
  hooks: {
    onDeath: async ctx => {
      if (impaired(ctx)) return;
      const candidates = ctx.scriptRoles.filter(r => r.team === 'minion');
      if (!candidates.length) return;
      await ctx.action.run('plagueDoctorGrant', async () => {
        const chosen = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '瘟疫医生死亡，请选择一个爪牙能力。可以选择在场的角色。', candidates: candidates.map(r => ({ ...r, name: characterName(r.id) ?? r.id })) });
        if (impaired(ctx)) return;
        if (!await applyPlagueDoctorGrantJinx(ctx, chosen.id)) {
          await ctx.grantAbility!({ seat: STORYTELLER_SEAT, role: chosen.id, impairmentMode: 'none', persistAfterGranterDeath: true });
        }
      });
    },
  },
});
