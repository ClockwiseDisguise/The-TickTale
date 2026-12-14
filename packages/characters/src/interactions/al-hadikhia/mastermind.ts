import type {InteractionRule, PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {impaired} from '../../ability/ability.js';
export const trialKey = 'interaction.al-hadikhia-mastermind';
interface Trial {seat: number; day: number; source: number; instance: string; demonInstance: string; winner?: 'good' | 'evil'}
export function activeAlHadikhiaTrial(ctx: PluginContext): Trial | undefined {
  const trial = ctx.gameFlags.get(trialKey) as unknown as Trial | undefined;
  if (!trial || trial.day !== ctx.clock.dayNumber) return;
  const demon = ctx.players.find(player => player.seat === trial.seat);
  const source = ctx.players.find(player => player.seat === trial.source);
  if (!demon || demon.alive || ctx.abilityInstanceIdFor(demon) !== trial.demonInstance
    || !source?.alive || !ctx.abilityIsEffective(source, 'mastermind', trial.instance)
    || ctx.demons().some(player => player.actualAlive ?? player.alive)) return;
  return trial;
}
export const alHadikhiaMastermind: InteractionRule = {...getInteractionDescription('al-hadikhia-mastermind'), hooks: {
  onExecution: async (ctx, event) => {
    if (ctx.ability.role !== 'mastermind' || ctx.ability.mode !== 'actual' || !ctx.self.alive
      || !ctx.ability.active || impaired(ctx) || event.died !== true) return;
    const role = event.deceasedIdentity?.role ?? ctx.players.find(p => p.seat === event.player.seat)?.role;
    if (role !== 'alhadikhia' || ctx.demons().some(p => p.actualAlive ?? p.alive)) return;
    // 当夜的生死选择取代普通主谋的额外白天，不能在次日再推迟结算。
    await ctx.update(draft => {delete draft.state.mastermind;});
    await ctx.gameFlags.set(trialKey, {seat: event.player.seat, day: ctx.clock.dayNumber, source: ctx.self.seat,
      instance: ctx.ability.rootInstanceId ?? ctx.ability.instanceId, demonInstance: ctx.abilityInstanceIdFor(event.player)});
  },
  winCondition: async ctx => {
    if (ctx.ability.role !== 'mastermind' || impaired(ctx) || !ctx.ability.active) return null;
    const trial = activeAlHadikhiaTrial(ctx);
    return trial ? trial.winner ? {winner: trial.winner, reason: 'al-hadikhia-mastermind'} : 'defer' : null;
  },
}};
