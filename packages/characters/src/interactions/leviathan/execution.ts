import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {impaired} from '../../ability/ability.js';
import {inPlay} from './common.js';
interface Protection {source: number; instance: string; role: string; targets: number[]; day: number}
const key = 'interaction.leviathan.protection';
export function leviathanProtection(id: string, role: string): InteractionRule {
  return {...getInteractionDescription(id), hooks: {
    onTargetsChosen: async (ctx, targets) => {
      if (role === 'soldier' || ctx.ability.role !== role || ctx.ability.mode !== 'actual' || !ctx.ability.active || impaired(ctx)) return;
      const records = ctx.gameFlags.get(key) as unknown as Protection[] | undefined;
      const instance = ctx.ability.rootInstanceId ?? ctx.ability.instanceId;
      await ctx.gameFlags.set(key, [...(records ?? []).filter(record => record.day === ctx.clock.nightNumber
          && (record.instance !== instance || record.role !== role)).map(record => ({...record})),
        {source: ctx.self.seat, instance, role, targets: targets.map(target => target.seat), day: ctx.clock.nightNumber}]);
    },
    onEvent: async (ctx, event) => {
      if (event.type !== 'executionCommitted' || ctx.ability.role !== 'leviathan' || ctx.ability.mode !== 'actual'
        || !ctx.self.alive || !ctx.ability.active || impaired(ctx) || event.event.nominator?.seat !== ctx.self.seat) return;
      const target = event.event.player;
      const protectedTarget = role === 'soldier' ? ctx.abilityIsEffective(target, role)
        : ((ctx.gameFlags.get(key) as unknown as Protection[] | undefined) ?? []).some(record => record.role === role && record.day === ctx.clock.dayNumber
          && record.targets.includes(target.seat) && ctx.abilityIsEffective({seat: record.source, alive: true}, role, record.instance));
      if (protectedTarget) await ctx.update(draft => {draft.state.leviathanJinxVerdict = {execution: ctx.history.executions.length + 1, reason: id};});
    },
    winCondition: async (ctx, event) => {
      const won = ctx.state.leviathanJinxVerdict as {execution: number; reason: string} | undefined;
      return ctx.ability.role === 'leviathan' && ctx.ability.mode === 'actual' && event.trigger === 'execution'
        && won?.reason === id && won.execution === ctx.history.executions.length ? {winner: 'good', reason: id} : null;
    },
  }};
}
export const leviathanGrandmother: InteractionRule = {...getInteractionDescription('leviathan-grandmother'), hooks: {
  onEvent: async (ctx, event) => {
    if (event.type !== 'otherDeath' || ctx.ability.role !== 'grandmother' || ctx.ability.mode !== 'actual' || !ctx.self.alive || !ctx.ability.active || impaired(ctx)
      || !event.event.tags.includes('execution') || !inPlay(ctx, 'leviathan') || (ctx.state.grandmother as {seat: number} | undefined)?.seat !== event.event.player.seat) return;
    await ctx.update(draft => {draft.state.leviathanGrandmotherExecution = ctx.history.executions.length + 1;});
  },
  winCondition: async (ctx, event) => ctx.ability.role === 'grandmother' && ctx.ability.mode === 'actual' && event.trigger === 'execution'
    && ctx.state.leviathanGrandmotherExecution === ctx.history.executions.length ? {winner: 'evil', reason: 'leviathan-grandchild-executed'} : null,
}};
export const leviathanMayor: InteractionRule = {...getInteractionDescription('leviathan-mayor'), hooks: {
  winCondition: async (ctx, event) => {
    if (!['leviathan', 'mayor'].includes(ctx.ability.role) || ctx.ability.mode !== 'actual' || event.trigger !== 'dusk' || ctx.clock.dayNumber !== 5
      || ctx.history.executions.some(execution => execution.day === 5) || !ctx.abilityProviders('leviathan').some(player => player.alive)
      || !ctx.abilityProviders('mayor').some(player => player.alive && ctx.abilityIsEffective(player, 'mayor'))) return null;
    return {winner: 'good', reason: 'leviathan-mayor-day-five'};
  },
}};
