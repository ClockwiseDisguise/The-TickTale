import type { PluginContext, SetupCandidateView, SetupModifier } from '@ticktale/core';

export const ALCHEMIST_GUESS_ROLES = ['spy', 'widow', 'wraith', 'gudiao'];
export const alchemistForcedChoiceKey = 'interaction.alchemist.forcedDemonChoice';

function allowedAbility(role: string, inPlay: ReadonlySet<string>, granterRole?: string): boolean {
  return (![...ALCHEMIST_GUESS_ROLES, 'marionette', 'organgrinder'].includes(role) || inPlay.has(role))
    && (role !== 'mastermind' || !inPlay.has(role)) && role !== granterRole;
}

export function alchemistSetupCandidates(view: SetupCandidateView) {
  const inPlay = new Set(view.seats.map(seat => seat.role));
  return view.scriptRoles.filter(role => view.registry.get(role)?.team === 'minion' && allowedAbility(role, inPlay));
}

export function changesInitialBag(setup: SetupModifier | undefined) {
  return setup?.noStartingDemon === true || setup?.outsiderDelta !== undefined;
}

export function alchemistPreparationCandidates(view: SetupCandidateView) {
  return alchemistSetupCandidates(view).filter(role => changesInitialBag(view.registry.get(role)?.setup));
}

export function alchemistCandidates(ctx: PluginContext) {
  const own = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
  const inPlay = new Set(ctx.players.map(player => player.role));
  return ctx.scriptRoles.filter(r => r.team === 'minion'
    && allowedAbility(r.id, inPlay, own?.granter?.role));
}

export function alchemistHasNoBorrowedAbility(role: string): boolean {
  return [...ALCHEMIST_GUESS_ROLES, 'marionette', 'mastermind'].includes(role);
}
