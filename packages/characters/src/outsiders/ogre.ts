import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import type { NightContext } from '@ticktale/core';
async function chooseFriend(ctx: NightContext): Promise<void> {
  await ctx.action.run('friend', async () => {
    const target = await ctx.choose.player({ prompt: '食人魔：请选择另一名玩家。', candidates: ctx.players.filter(p => p.seat !== ctx.self.seat).map(playerRef) });
    await confirmAction(ctx, { action: 'friend', targets: [target.seat], impaired: impaired(ctx) });
    if (ctx.ability.mode !== 'actual' || !ctx.ability.active || !ctx.self.alive) return;
    const registered = await ctx.registration.identity(target, 'alignment', 'selectedRole');
    const alignment = await ctx.interactions.alignmentDecision({ target, alignment: registered.alignment });
    // The exception is drunkenness/poison, never simulated abilities.
    if (ctx.ability.active && ctx.self.alive) {
      const changed = ctx.self.alignment !== alignment;
      await ctx.changeAlignment(ctx.self, alignment);
      if (changed && alignment === 'evil' && registered.role === 'gudiao' && ctx.self.alignment === 'evil'
        && ctx.interactions.informationPrerequisite('ogre.gudiao'))
        await ctx.inform({ type: 'alignment', alignment });
    }
  });
}
export const ogre = defineCharacter('ogre', '食人魔', { team: 'outsider', firstNightOrder: 296,
  hooks: firstInformationHooks('ogreFriendChosen', 296, chooseFriend) });
