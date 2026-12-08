import type { PluginContext } from '@ticktale/core';

export const ALCHEMIST_GUESS_ROLES = ['spy', 'widow', 'wraith'];
export const alchemistForcedChoiceKey = 'interaction.alchemist.forcedDemonChoice';

export function alchemistCandidates(ctx: PluginContext) {
  const own = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
  return ctx.scriptRoles.filter(r => r.team === 'minion'
    && (!['spy', 'widow', 'wraith', 'marionette', 'organgrinder'].includes(r.id) || ctx.players.some(p => p.role === r.id))
    && (r.id !== 'mastermind' || !ctx.players.some(p => p.role === 'mastermind'))
    && r.id !== own?.granter?.role);
}

export function alchemistHasNoBorrowedAbility(role: string): boolean {
  return [...ALCHEMIST_GUESS_ROLES, 'marionette', 'mastermind'].includes(role);
}
