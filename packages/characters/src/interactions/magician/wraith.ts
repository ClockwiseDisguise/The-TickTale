import type { CharacterHooks, CharacterPlugin, InteractionRule, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { impaired } from '../../ability/ability.js';
import { correctGuess, guessDeclaration } from '../../townsfolk/alchemist.js';
import { alchemistForcedChoiceKey } from '../alchemist/ability-policy.js';
import { forcedTarget } from '../alchemist/rules.js';

const tag = 'magician-wraith';
function eligible(ctx: PluginContext) {
  return ctx.clock.phase === 'day' && ctx.ability.mode === 'actual' && ctx.ability.active
    && ctx.self.alive && ctx.self.actualAlive !== false && ctx.state.magicianExecution === ctx.history.executions.length;
}
async function close(ctx: PluginContext) {
  if (ctx.state.magicianExecution !== undefined) await ctx.update(d => { delete d.state.magicianExecution; });
}

export const magicianGuess: CharacterPlugin['dayAbilities'] = {
  declarations: [guessDeclaration('wraith', 'magician')],
  actual: (ctx, id) => id === tag ? { eligible: eligible(ctx), remaining: eligible(ctx) ? 1 : 0 } : undefined,
  project: view => {
    if (!view.scriptRoles?.some(role => role.id === 'wraith')) return { abilities: [] };
    const execution = view.entries.findLast(entry => entry.day === view.day && entry.phase === 'day' && entry.event.type === 'execution.resolved');
    if (!execution) return { abilities: [] };
    const used = view.entries.some(({ seq, event }) => seq > execution.seq && event.type === 'public.claim'
      && event.seat === view.seat && event.claim.type === 'custom' && event.claim.tag === tag);
    return { abilities: [{ role: 'magician', guessRole: 'wraith', epoch: execution.id,
      remaining: !used && view.publiclyAlive !== false ? 1 : 0 }] };
  },
};
export const magicianGuessHooks: CharacterHooks = {
  onExecution: async ctx => {
    if (ctx.self.alive && ctx.clock.phase === 'day' && ctx.scriptRoles.some(role => role.id === 'wraith'))
      await ctx.update(d => { d.state.magicianExecution = ctx.history.executions.length; });
  },
  onPublicClaim: async (ctx, event) => {
    if (event.player.seat !== ctx.self.seat || event.claim.type !== 'custom' || event.claim.tag !== tag || !eligible(ctx)) return;
    const target = correctGuess(ctx, event.claim, 'wraith');
    await close(ctx);
    if (target && !impaired(ctx)) await ctx.gameFlags.set(alchemistForcedChoiceKey,
      { source: 'magician', role: 'wraith', target: target.seat, night: ctx.clock.nightNumber });
  },
  onDusk: close, onAbilityLost: close,
  onDawn: async ctx => {
    const forced = ctx.gameFlags.get(alchemistForcedChoiceKey) as { night: number } | undefined;
    if (forced && forced.night <= ctx.clock.dayNumber) await ctx.gameFlags.set(alchemistForcedChoiceKey, null);
  },
};
export const magicianWraith: InteractionRule = {
  ...getInteractionDescription(tag),
  hooks: {
    requiredPlayerSeats: (ctx, query) => {
      if (query.chooserSeat !== ctx.self.seat) return;
      const target = forcedTarget(ctx, 'wraith', 'magician');
      if (target !== undefined && query.candidates.some(player => player.seat === target)) return [target];
    },
  },
};
