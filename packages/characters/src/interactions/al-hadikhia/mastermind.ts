import type {InteractionRule, PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {impaired} from '../../ability/ability.js';
export const trialKey = 'interaction.al-hadikhia-mastermind';
interface Trial {seat: number; day: number; source: number; instance: string; winner?: 'good' | 'evil'}
export function activeAlHadikhiaTrial(ctx: PluginContext): Trial | undefined {
  const trial = ctx.gameFlags.get(trialKey) as unknown as Trial | undefined;
  return trial && trial.day === ctx.clock.dayNumber
    && ctx.abilityIsEffective({seat: trial.source, alive: true}, 'mastermind', trial.instance) ? trial : undefined;
}
export const alHadikhiaMastermind: InteractionRule = {...getInteractionDescription('al-hadikhia-mastermind'), hooks: {
  onExecution: async (ctx, event) => {
    if (ctx.ability.role !== 'mastermind' || !ctx.ability.active || impaired(ctx) || event.died !== true) return;
    const role = event.deceasedIdentity?.role ?? ctx.players.find(p => p.seat === event.player.seat)?.role;
    if (role !== 'alhadikhia' || ctx.demons().some(p => p.alive)) return;
    await ctx.gameFlags.set(trialKey, {seat: event.player.seat, day: ctx.clock.dayNumber, source: ctx.self.seat, instance: ctx.ability.instanceId});
  },
  winCondition: async ctx => {
    if (ctx.ability.role !== 'mastermind' || impaired(ctx) || !ctx.ability.active) return null;
    const trial = activeAlHadikhiaTrial(ctx);
    return trial ? trial.winner ? {winner: trial.winner, reason: 'al-hadikhia-mastermind'} : 'defer' : null;
  },
}};
