import { defineCharacter } from '../define-character.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';

export const hermit = defineCharacter('hermit', '隐士', {
  team: 'outsider', setup: { outsiderDelta: [0, -1] },
  hooks: {
    onSetup: async ctx => {
      if (ctx.state.hermitInitialized) {
        const disguise = ctx.state.hermitDisguise as string | undefined;
        return disguise ? { role: disguise, alignment: ctx.self.alignment } : undefined;
      }
      await ctx.update(d => { d.state.hermitInitialized = true; });
      const roles = ctx.scriptRoles.filter(r => r.team === 'outsider' && r.id !== 'hermit');
      for (const role of roles.filter(r => r.id !== 'drunk')) {
        await ctx.grantAbility!({ role: role.id, impairmentMode: 'owner', persistAfterGranterDeath: true, persistAfterOwnerDeath: continuesAfterDeath(role.id), hiddenFromOwner: true });
      }
      if (roles.some(r => r.id === 'drunk')) {
        const candidates = ctx.scriptRoles.filter(r => r.team === 'townsfolk');
        const notInPlay = candidates.filter(r => !ctx.players.some(p => p.role === r.id));
        if (!candidates.length) return;
        const chosen = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '隐士／酒鬼：选择其以为拥有的镇民身份；其他外来者能力照常生效', candidates: (notInPlay.length ? notInPlay : candidates).map(r => ({ ...r, name: r.id })) });
        await ctx.update(d => { d.state.hermitDisguise = chosen.id; });
        await ctx.grantAbility!({ role: chosen.id, mode: 'simulated', hiddenFromOwner: true, persistAfterGranterDeath: true });
        return { role: chosen.id, alignment: ctx.self.alignment };
      }
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.hermitInitialized; delete d.state.hermitDisguise; }); },
  },
});
