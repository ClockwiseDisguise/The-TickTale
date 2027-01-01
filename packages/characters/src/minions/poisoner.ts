import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { clearBmrMalady, synchronizeMinionPoison, type BmrMaladyRecord } from '../ability/bmr-malady.js';

const releasePoison = (ctx: PluginContext) => clearBmrMalady(ctx, 'poison');
async function poison(ctx: NightContext): Promise<void> {
  return ctx.action.run('poison', async () => {
    const target = await ctx.choose.player({
      prompt: '投毒者：选择一名玩家，他在今晚和明天白天中毒',
      candidates: ctx.players.map(playerRef),
    });
    await confirmAction(ctx, { action: 'poison', targets: [target.seat], impaired: impaired(ctx), ...ctx.preview.effect(target, 'poisoned') });
    if (impaired(ctx) || !ctx.ability.active) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat
      });
      return;
    }
    await ctx.update(draft => {
      const previous = draft.state.poison as BmrMaladyRecord | undefined;
      if (previous)
        draft.effects.end(previous.effectId);
      const effectId = draft.effects.create({
        target, kind: 'poisoned', key: 'poisoner-poison'
      });
      draft.state.poison = {
        target: target.seat, effectId
      } satisfies BmrMaladyRecord;
    });
    ctx.action.resolve({
      outcome: 'effective', targetSeat: target.seat
    });
  });
}
export const poisoner = defineCharacter('poisoner', '投毒者', {
  team: 'minion',
  firstNightOrder: 58,
  order: 58,
  hooks: {
    onFirstNight: poison,
    onNight: poison,
    onDusk: releasePoison,
    onAbilityLost: releasePoison,
    onStatusChanged: ctx => synchronizeMinionPoison(ctx, ctx.state.poison as BmrMaladyRecord | undefined),
  },
});
