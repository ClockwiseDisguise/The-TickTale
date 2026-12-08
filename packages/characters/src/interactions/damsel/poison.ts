import type { EffectId, InteractionHooks, PluginContext } from '@ticktale/core';

export function damselReaderHistory(reader: 'spy' | 'widow'): InteractionHooks {
  return { onRoleChanged: async (ctx, event) => {
    if (ctx.ability.mode !== 'actual' || ![event.before, event.after].includes(reader)) return;
    await ctx.gameFlags.set('interaction.damsel.grimoireReaderWasInPlay', true); return true;
  } };
}

/** Historical presence is game-wide; losing a grimoire reader never cures a Damsel. */
export async function maintainDamselPoison(ctx: PluginContext): Promise<void> {
  if (ctx.ability.mode !== 'actual' || ctx.ability.role !== 'damsel') return;
  const readers = ['spy', 'widow'];
  if (readers.some(role => ctx.players.some(p => p.role === role) || ctx.grantedAbilities?.some(g => g.mode === 'actual' && g.role === role))) {
    await ctx.gameFlags.set('interaction.damsel.grimoireReaderWasInPlay', true);
  }
  if (ctx.gameFlags.get('interaction.damsel.grimoireReaderWasInPlay') !== true) return;
  const effect = ctx.state.damselPoisonEffect ? ctx.effects.get(ctx.state.damselPoisonEffect as EffectId) : undefined;
  if (effect && effect.state !== 'ended') return;
  await ctx.update(d => { d.state.damselPoisonEffect = d.effects.create({ target: ctx.self.seat, kind: 'poisoned', key: 'damsel-grimoire-poison' }); });
}
