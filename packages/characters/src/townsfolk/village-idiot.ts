import { defineCharacter } from '../define-character.js';
import type { EffectId, NightContext, PluginContext } from '@ticktale/core';
import { informationRef, originalChoice, playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
const tokens = 3;
export function hasSpareVillageIdiotToken(ctx: Pick<PluginContext, 'abilityProviders'>) {
  return ctx.abilityProviders('villageidiot').length < tokens;
}

interface DrunkIdiot { seat: number; effectId: EffectId }
const marker = (ctx: PluginContext) => ctx.gameFlags.get('villageIdiot.drunk') as unknown as DrunkIdiot | undefined;
export async function initializeVillageIdiots(ctx: PluginContext, reconsider = false): Promise<void> {
  if (ctx.ability.mode !== 'actual' || !ctx.ability.active) return;
  const copies = ctx.abilityProviders('villageidiot');
  const previous = marker(ctx);
  if (previous && !reconsider || copies.length < 2) return;
  await ctx.action.run('setup', async () => {
    const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '村夫：指定恰好一名村夫持续醉酒', candidates: copies.map(playerRef), count: { min: 1, max: 1 } });
    if (!target) return;
    let effectId!: EffectId;
    await ctx.update(d => { if (previous) d.effects.end(previous.effectId); effectId = d.effects.create({ target, kind: 'drunk', key: 'village-idiot-extra' }); });
    await ctx.gameFlags.set('villageIdiot.drunk', { seat: target.seat, effectId });
  });
}
async function learn(ctx: NightContext): Promise<void> {
  await initializeVillageIdiots(ctx);
  if (!ctx.ability.active || !ctx.self.alive) return;
  await ctx.action.run('information', async () => {
    const target = await ctx.choose.player({ prompt: '村夫：选择一名玩家，得知其阵营', candidates: ctx.players.map(playerRef) });
    const messages = (['good', 'evil'] as const).map(alignment => ({ type: 'villageIdiotAlignment' as const, player: informationRef(originalChoice(ctx, target)), alignment }));
    await planInformation(ctx, { prompt: '村夫：告知所选玩家的阵营', messages,
      reads: [{ player: target, reading: 'alignment', purpose: 'selectedRole' }], registrationEquivalence: identity => identity.alignment,
      evaluate: identities => messages.filter(m => m.alignment === identities.get(target.seat)!.alignment) });
  });
}
export const villageIdiot = defineCharacter('villageidiot', '村夫', { team: 'townsfolk', firstNightOrder: 284, order: 284, setup: { maxInstances: tokens },
  hooks: { onSetup: initializeVillageIdiots, onFirstNight: learn, onNight: learn,
    onAbilityLost: async (ctx, event) => { const current = marker(ctx); if (event.reason === 'roleChange' && current?.seat === ctx.self.seat) {
      await ctx.update(d => { d.effects.end(current.effectId); }); await ctx.gameFlags.set('villageIdiot.drunk', null);
    } },
  } });
