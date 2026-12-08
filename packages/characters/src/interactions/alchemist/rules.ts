import type { InteractionHooks, PluginContext } from '@ticktale/core';
import { alchemistForcedChoiceKey } from './ability-policy.js';
import { comesFromGrantedRole, grantedRoleRules } from '../granted-source.js';
import {alchemistOrganGrinder} from './organ-grinder.js';
function forcedTarget(ctx: PluginContext): number | undefined {
  const forced = ctx.gameFlags.get(alchemistForcedChoiceKey) as { target: number; night: number } | undefined;
  return forced && forced.night === ctx.clock.nightNumber && ctx.clock.phase === 'night' && ctx.ability.mode === 'actual'
    && ctx.character?.(ctx.ability.role)?.team === 'demon' ? forced.target : undefined;
}
const policies: Record<string, InteractionHooks> = { 'alchemist-boffin': { onAbilityAcquired: async ctx => {
  if (ctx.ability.role === 'boffin' && comesFromGrantedRole(ctx, 'alchemist')) await ctx.gameFlags.set(`interaction.alchemist-boffin.hidden.${ctx.ability.instanceId}`, true);
} } };
policies['alchemist-summoner']={informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&comesFromGrantedRole(ctx,'alchemist')&&kind==='summoner.playerChoice'?false:undefined};
policies['alchemist-organ-grinder'] = alchemistOrganGrinder;
for (const role of ['spy','widow']) policies[`alchemist-${role}`] = {
  playerChoiceCandidates: (ctx, query) => { const target = forcedTarget(ctx); return target === undefined || (query.count ?? 1) > 1 ? undefined : query.candidates.filter(p => p.seat === target); },
  validatePlayerChoice: (ctx, targets) => { const target = forcedTarget(ctx); return target === undefined || targets.some(p => p.seat === target); },
};
for (const role of ['marionette','mastermind']) policies[`alchemist-${role}`] = { onAbilityAcquired: async ctx => {
  if (ctx.ability.role === role && comesFromGrantedRole(ctx, 'alchemist')) await ctx.revokeAbility!(ctx.ability.instanceId);
} };
export const alchemistGrantInteractions = grantedRoleRules('alchemist-', policies);
