import type { EffectId, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

interface PoisonRecord {
  readonly target: number;
  readonly effectId: EffectId;
}
function poisonRecord(ctx: PluginContext): PoisonRecord | undefined {
  return ctx.state.poison as PoisonRecord | undefined;
}
async function releasePoison(ctx: PluginContext): Promise<void> {
  const record = poisonRecord(ctx);
  if (!record)
    return;
  await ctx.update(draft => {
    draft.effects.end(record.effectId);
    delete draft.state.poison;
  });
}
async function poison(ctx: NightContext): Promise<void> {
  return ctx.action.run('poison', async () => {
    const target = await ctx.choose.player({
      prompt: '投毒者：选择一名玩家，他在今晚和明天白天中毒',
      candidates: ctx.players.map(playerRef),
    });
    await confirmAction(ctx, { action: 'poison', targets: [target.seat], impaired: impaired(ctx), ...ctx.preview.effect(target, 'poisoned') }, { confirmationPolicy: 'routine' });
    if (impaired(ctx) || !ctx.ability.active) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat
      });
      return;
    }
    await ctx.update(draft => {
      const previous = draft.state.poison as PoisonRecord | undefined;
      if (previous)
        draft.effects.end(previous.effectId);
      const effectId = draft.effects.create({
        target, kind: 'poisoned', key: 'poisoner-poison'
      });
      draft.state.poison = {
        target: target.seat, effectId
      } satisfies PoisonRecord;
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
    onStatusChanged: async ctx => {
      const record = poisonRecord(ctx);
      // Self-poison is an anchor: suspending it would cause recovery/poison oscillation.
      if (!record)
        return;
      const effect = ctx.effects.get(record.effectId);
      if (!effect || effect.state === 'ended')
        return;
      const suspended = effect.suspensions.some(reason => reason.by === ctx.ability.instanceId && reason.reason === 'source-impaired');
      const disabled = !ctx.ability.active || (record.target !== ctx.self.seat && impaired(ctx));
      if (disabled === suspended)
        return;
      await ctx.update(draft => {
        if (disabled)
          draft.effects.suspend(record.effectId, {
            reason: 'source-impaired'
          });
        else
          draft.effects.resume(record.effectId, {
            reason: 'source-impaired'
          });
      });
    },
  },
});
