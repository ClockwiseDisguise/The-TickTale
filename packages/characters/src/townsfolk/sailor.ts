import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { chooseBmrDrunk, clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';

const record = (ctx: PluginContext) => ctx.state.sailor as BmrMaladyRecord | undefined;
const clear = (ctx: PluginContext) => clearBmrMalady(ctx, 'sailor');

async function drink(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive) return;
  return ctx.action.run('drink', async () => {
    const chosen = await ctx.choose.player({
      prompt: '水手：选择一名存活玩家，你或他之一会醉酒到下个黄昏',
      candidates: ctx.players.filter(player => player.alive).map(playerRef),
    });
    const candidates = chosen.seat === ctx.self.seat ? [chosen] : [playerRef(ctx.self), chosen];
    const target = await chooseBmrDrunk(ctx, candidates, '水手：指定水手或他选择的玩家之一醉酒');
    await confirmAction(ctx, { action: 'drink', targets: [chosen.seat], drunkSeat: target.seat, impaired: impaired(ctx), ...ctx.preview.effect(target, 'drunk') });
    if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== ctx.ability.role) {
      ctx.action.resolve({ outcome: 'ineffective', reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired', targetSeat: chosen.seat });
      return;
    }
    await ctx.update(draft => {
      const previous = draft.state.sailor as BmrMaladyRecord | undefined;
      if (previous) draft.effects.end(previous.effectId);
      const effectId = draft.effects.create({ target, kind: 'drunk', key: 'sailor-drunk' });
      draft.state.sailor = { target: target.seat, effectId } satisfies BmrMaladyRecord;
    });
    ctx.action.resolve({ outcome: 'effective', targetSeat: chosen.seat });
  });
}

export const sailor = defineCharacter('sailor', '水手', {
  team: 'townsfolk', firstNightOrder: 42, order: 42,
  hooks: {
    onFirstNight: drink, onNight: drink, onDusk: clear, onAbilityLost: clear,
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
    passive: { deathImmunity: (ctx, intent) => ctx.self.alive && !impaired(ctx) && intent.target.seat === ctx.self.seat },
  },
});
