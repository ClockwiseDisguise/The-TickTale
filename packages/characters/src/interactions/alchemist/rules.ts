import type { InteractionHooks, PluginContext } from '@ticktale/core';
import { ALCHEMIST_GUESS_ROLES, alchemistForcedChoiceKey } from './ability-policy.js';
import { comesFromGrantedRole, grantedRoleRules } from '../granted-source.js';
import {alchemistOrganGrinder} from './organ-grinder.js';
export function forcedTarget(ctx: PluginContext, role: string, source = 'alchemist'): number | undefined {
  const forced = ctx.gameFlags.get(alchemistForcedChoiceKey) as { role: string; target: number; night: number; source?: string } | undefined;
  if (forced?.role !== role || (forced.source ?? 'alchemist') !== source || forced.night !== ctx.clock.nightNumber || ctx.clock.phase !== 'night'
    || ctx.ability.mode !== 'actual' || !ctx.ability.active || ctx.self.team !== 'demon'
    || ctx.character(ctx.ability.role)?.team !== 'demon') return;
  // Sequential attacks have already fulfilled the constraint once the required seat was selected, even if protected.
  if (ctx.history.attacks.some(attack => attack.night === forced.night && attack.actor === ctx.self.seat
    && attack.mode === 'actual' && attack.abilityInstanceId === ctx.ability.instanceId && attack.targets.includes(forced.target))) return;
  return forced.target;
}
const policies: Record<string, InteractionHooks> = { 'alchemist-boffin': { onAbilityAcquired: async ctx => {
  if (ctx.ability.role === 'boffin' && comesFromGrantedRole(ctx, 'alchemist')) await ctx.gameFlags.set(`interaction.alchemist-boffin.hidden.${ctx.ability.instanceId}`, true);
} } };
policies['alchemist-summoner']={informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&comesFromGrantedRole(ctx,'alchemist')&&kind==='summoner.playerChoice'?false:undefined};
policies['alchemist-organ-grinder'] = alchemistOrganGrinder;
for (const role of ALCHEMIST_GUESS_ROLES) policies[`alchemist-${role}`] = {
  requiredPlayerSeats: (ctx, query) => {
    if (query.chooserSeat !== ctx.self.seat) return;
    const target = forcedTarget(ctx, role);
    // A restricted preliminary choice cannot fulfil the obligation. Keep it for the next eligible choice.
    if (target !== undefined && query.candidates.some(player => player.seat === target)) return [target];
  },
};
for (const role of ['marionette','mastermind']) policies[`alchemist-${role}`] = { onAbilityAcquired: async ctx => {
  if (ctx.ability.role === role && comesFromGrantedRole(ctx, 'alchemist')) await ctx.revokeAbility!(ctx.ability.instanceId);
} };
export const alchemistGrantInteractions = grantedRoleRules('alchemist-', policies);
