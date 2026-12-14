import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { impaired } from '../../ability/ability.js';

const key = 'interaction.vizier.fearmongerChoice';
interface Choice { source: number; instance: string; target: number; effective: boolean }
export const vizierFearmonger: InteractionRule = {
  ...getInteractionDescription('vizier-fearmonger'),
  hooks: {
    onTargetsChosen: async (ctx, targets) => {
      if (ctx.ability.role !== 'fearmonger' || ctx.ability.mode !== 'actual' || !ctx.ability.active || targets.length !== 1) return;
      const instance = ctx.ability.rootInstanceId ?? ctx.ability.instanceId;
      const records = ctx.gameFlags.get(key) as unknown as readonly Choice[] | undefined;
      await ctx.gameFlags.set(key, [...(records ?? []).filter(record => record.instance !== instance).map(record => ({ ...record })),
        { source: ctx.self.seat, instance, target: targets[0]!.seat, effective: !impaired(ctx) }]);
      for (const player of ctx.abilityProviders('vizier').filter(player => player.alive && ctx.abilityIsEffective(player, 'vizier'))) {
        await ctx.informPlayer(player, { type: 'abilityChoice', role: 'fearmonger', players: [{ seat: targets[0]!.seat }] });
      }
    },
    allowsImmediateExecution: (ctx, event) => {
      if (ctx.ability.role !== 'vizier') return;
      const records = ctx.gameFlags.get(key) as unknown as readonly Choice[] | undefined;
      if (records?.some(record => {
        if (!record.effective || record.target !== event.nominee.seat) return false;
        return ctx.abilityIsEffective({seat: record.source, alive: true}, 'fearmonger', record.instance);
      })) return false;
    },
  },
};
