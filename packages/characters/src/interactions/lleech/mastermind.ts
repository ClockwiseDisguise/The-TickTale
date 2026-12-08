import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import type { Alignment, PluginContext } from '@ticktale/core';
import { impaired } from '../../ability/ability.js';

interface ExtraDay { day: number; demon: number; demonInstance: string; mastermind: number; losingAlignment?: Alignment }
const extraDay = (ctx: PluginContext) => ctx.gameFlags.get('interaction.lleech-mastermind') as unknown as ExtraDay | undefined;
export const lleechMastermind: InteractionRule = { ...getInteractionDescription('lleech-mastermind'), hooks: {
    interceptDeathLink: async (ctx, event) => {
      if (ctx.ability.role !== 'lleech' || ctx.ability.mode !== 'actual' || impaired(ctx) || !event.tags.includes('execution')
        || ctx.players.some(p => p.seat !== ctx.self.seat && p.team === 'demon' && (p.actualAlive ?? p.alive))) return false;
      const master = ctx.abilityProviders('mastermind').find(p => p.alive && !p.status.drunk && !p.status.poisoned);
      if (!master) return false;
      await ctx.update(d => { const r = d.state.lleech as { effectId: Parameters<typeof d.effects.end>[0]; disabled?: boolean }; d.effects.end(r.effectId); r.disabled = true; });
      await ctx.gameFlags.set('interaction.lleech-mastermind', { day: ctx.clock.dayNumber, demon: ctx.self.seat, demonInstance: ctx.abilityInstanceIdFor(ctx.self), mastermind: master.seat });
      const hosts = { ...(ctx.gameFlags.get('lleech.hosts') as Record<string, {owner: number; host: number}> | undefined) };
      delete hosts[ctx.ability.instanceId]; await ctx.gameFlags.set('lleech.hosts', hosts);
      return true;
    },
    onExecution: async (ctx, event) => {
      const r = extraDay(ctx);
      if (ctx.ability.role !== 'mastermind' || !r || r.mastermind !== ctx.self.seat || ctx.clock.dayNumber !== r.day + 1 || ctx.clock.phase !== 'day') return;
      const alignment = ctx.players.find(p => p.seat === event.player.seat)?.alignment;
      if (alignment) await ctx.gameFlags.set('interaction.lleech-mastermind', { ...r, losingAlignment: alignment });
    },
    winCondition: async (ctx, event) => {
      const r = extraDay(ctx);
      if (!r || ctx.ability.mode !== 'actual') return null;
      const demon = ctx.players.find(p => p.seat === r.demon);
      if (!demon || ctx.abilityInstanceIdFor(demon) !== r.demonInstance) return null;
      if (ctx.ability.role === 'lleech' && ctx.self.seat === r.demon) {
        return ctx.abilityProviders('mastermind').some(p => p.seat === r.mastermind) ? null : { winner: 'good', reason: 'lleech-mastermind-inactive' };
      }
      if (ctx.ability.role !== 'mastermind' || r.mastermind !== ctx.self.seat) return null;
      if (!ctx.ability.active || impaired(ctx)) return { winner: 'good', reason: 'lleech-mastermind-inactive' };
      if (ctx.players.some(p => p.seat !== r.demon && p.team === 'demon' && (p.actualAlive ?? p.alive))) return null;
      if (r.losingAlignment) return { winner: r.losingAlignment === 'good' ? 'evil' : 'good', reason: 'mastermind-execution' };
      if (ctx.clock.dayNumber > r.day + 1 || ctx.clock.phase === 'day' && ctx.clock.dayNumber === r.day + 1 && event.trigger === 'dusk') return { winner: 'good', reason: 'mastermind-no-execution' };
      return 'defer';
    },
  } };
