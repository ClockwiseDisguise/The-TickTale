import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { guardedYesterday, neighbours } from '../ability/huadeng-circle.js';
import { impaired } from '../ability/ability.js';

// Check neighbours before the executed seat is removed. Bind the verdict to this execution only.
function protectedExecution(demon: string, role: string): InteractionRule {
  const id = demon + '-' + role;
  return { ...getInteractionDescription(id), hooks: {
    onEvent: async (ctx, event) => {
      if (event.type !== 'executionCommitted' || event.event.nominator?.seat !== ctx.self.seat
        || ctx.ability.role !== demon || !ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
      const seat = event.event.player.seat;
      const match = role === 'heshang'
        ? ctx.abilityProviders(role).some(p => ctx.abilityIsEffective(p, role) && neighbours(ctx, p.seat).some(n => n.seat === seat))
        : guardedYesterday(ctx, role, seat);
      if (match) await ctx.update(d => { d.state.huadengExecution = { id, index: ctx.history.executions.length + 1 }; });
    },
    winCondition: async (ctx, event) => {
      const mark = ctx.state.huadengExecution as { id: string; index: number } | undefined;
      return ctx.ability.role === demon && ctx.ability.mode === 'actual' && event.trigger === 'execution'
        && mark?.id === id && mark.index === ctx.history.executions.length ? { winner: 'good', reason: id } : null;
    },
  } };
}

export const huadengLaterInteractions: InteractionRule[] = [
  ...['riot', 'leviathan'].flatMap(demon => ['heshang', 'dagengren', 'xuncha'].map(role => protectedExecution(demon, role))),
  { ...getInteractionDescription('gudiao-magician'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'gudiao' && kind === 'gudiao.skip.magician' ? true : undefined,
  } },
  { ...getInteractionDescription('gudiao-ogre'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'ogre' && kind === 'ogre.gudiao' ? true : undefined,
  } },
];
