import type { InteractionRule, PluginContext, RecognitionPlan } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** The active Magician binding owns this projection, including grant impairment. */
export const magicianMarionette: InteractionRule = {
  ...getInteractionDescription('magician-marionette'),
  hooks: {},
};

export function magicianMarionetteRecognition(ctx: PluginContext, plan: RecognitionPlan): RecognitionPlan {
  const marionettes = new Set(ctx.abilityProviders('marionette').map(player => player.seat));
  if (plan.audience !== 'demon' || !marionettes.size) return plan;
  const neighbors = plan.demons.flatMap(seat => {
    const i = ctx.players.findIndex(p => p.seat === seat);
    return i < 0 ? [] : [ctx.players[(i + ctx.players.length - 1) % ctx.players.length]!.seat, ctx.players[(i + 1) % ctx.players.length]!.seat];
  });
  return { ...plan, concealMinionRoles: true,
    minions: [...new Set([...plan.minions.filter(seat => !marionettes.has(seat)), ...neighbors])] };
}
