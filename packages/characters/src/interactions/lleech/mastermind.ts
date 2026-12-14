import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import type { Alignment, PluginContext } from '@ticktale/core';
import { impaired } from '../../ability/ability.js';

interface ExtraDay { day: number; demon: number; demonInstance: string; mastermind: number; masterInstance: string; losingAlignment?: Alignment }
const key = 'interaction.lleech-mastermind';
const extraDay = (ctx: PluginContext) => ctx.gameFlags.get(key) as unknown as ExtraDay | undefined;

export async function clearLleechExtraDay(ctx: PluginContext): Promise<void> {
  if (extraDay(ctx)?.demonInstance === ctx.ability.instanceId) await ctx.gameFlags.set(key, null);
}

function masterActive(ctx: PluginContext, record: ExtraDay): boolean {
  const master = ctx.players.find(player => player.seat === record.mastermind);
  return !!master?.alive && ctx.abilityIsEffective(master, 'mastermind', record.masterInstance);
}
export const lleechMastermind: InteractionRule = { ...getInteractionDescription('lleech-mastermind'), hooks: {
    interceptDeathLink: async (ctx, event) => {
      if (ctx.ability.role !== 'lleech' || ctx.ability.mode !== 'actual' || impaired(ctx) || !event.tags.includes('execution')
        || ctx.demons().some(p => p.seat !== ctx.self.seat && (p.actualAlive ?? p.alive))) return false;
      const master = ctx.abilityProviders('mastermind').find(p => p.alive && ctx.abilityIsEffective(p, 'mastermind'));
      if (!master) return false;
      const masterInstance = [ctx.abilityInstanceIdFor(master), ...(ctx.grantedAbilities ?? [])
        .filter(grant => grant.seat === master.seat).map(grant => grant.id)]
        .find(instance => ctx.abilityIsEffective(master, 'mastermind', instance));
      if (!masterInstance) return false;
      await ctx.update(d => { const r = d.state.lleech as { effectId: Parameters<typeof d.effects.end>[0]; disabled?: boolean }; d.effects.end(r.effectId); r.disabled = true; });
      await ctx.gameFlags.set(key, { day: ctx.clock.dayNumber, demon: ctx.self.seat, demonInstance: ctx.ability.instanceId, mastermind: master.seat, masterInstance });
      const hosts = { ...(ctx.gameFlags.get('lleech.hosts') as Record<string, {owner: number; host: number}> | undefined) };
      delete hosts[ctx.ability.instanceId]; await ctx.gameFlags.set('lleech.hosts', hosts);
      return true;
    },
    onExecution: async (ctx, event) => {
      const r = extraDay(ctx);
      if (ctx.ability.role !== 'mastermind' || !r || r.mastermind !== ctx.self.seat || !masterActive(ctx, r)
        || ctx.clock.dayNumber !== r.day + 1 || ctx.clock.phase !== 'day') return;
      const alignment = event.deceasedIdentity?.alignment ?? ctx.players.find(p => p.seat === event.player.seat)?.alignment;
      if (alignment) await ctx.gameFlags.set(key, { ...r, losingAlignment: alignment });
    },
    winCondition: async (ctx, event) => {
      const r = extraDay(ctx);
      if (!r || ctx.ability.mode !== 'actual') return null;
      const demon = ctx.players.find(p => p.seat === r.demon);
      if (!demon?.alive || (ctx.abilityInstanceIdFor(demon) !== r.demonInstance
        && !ctx.grantedAbilities?.some(grant => grant.id === r.demonInstance && grant.seat === demon.seat))) return null;
      if (ctx.demons().some(p => p.seat !== r.demon && (p.actualAlive ?? p.alive))) {
        await ctx.gameFlags.set(key, null);
        return null;
      }
      if (ctx.ability.role === 'lleech' && ctx.self.seat === r.demon) {
        return masterActive(ctx, r) ? null : { winner: 'good', reason: 'lleech-mastermind-inactive' };
      }
      if (ctx.ability.role !== 'mastermind' || r.mastermind !== ctx.self.seat) return null;
      if (!masterActive(ctx, r)) return { winner: 'good', reason: 'lleech-mastermind-inactive' };
      if (r.losingAlignment) return { winner: r.losingAlignment === 'good' ? 'evil' : 'good', reason: 'mastermind-execution' };
      if (ctx.clock.dayNumber > r.day + 1 || ctx.clock.phase === 'day' && ctx.clock.dayNumber === r.day + 1 && event.trigger === 'dusk') return { winner: 'good', reason: 'mastermind-no-execution' };
      return 'defer';
    },
  } };
