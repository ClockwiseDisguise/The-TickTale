import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { informationEqual } from '../../validation/fake-info.js';
export const mathematicianMarionette: InteractionRule = { ...getInteractionDescription('mathematician-marionette'), hooks: {
  malfunctions: async ctx => {
    if (ctx.ability.role !== 'mathematician') return [];
    return ctx.history.resolutions.flatMap(event => {
      if (event.day !== ctx.clock.dayNumber || event.actor === ctx.self.seat || event.mode !== 'simulated'
        || !event.abilityLineage?.some(source => source.role === 'marionette' && source.mode === 'actual')) return [];
      const compared = !!event.referenceMessage && !!event.actualMessage;
      if (compared ? informationEqual(event.referenceMessage!, event.actualMessage!) : !['ineffective', 'noChange'].includes(event.outcome)) return [];
      return [{ ruleId: 'mathematician-marionette', seat: event.actor, reason: compared ? '提线木偶的模拟信息与正常信息不同。' : '请说书人确认模拟能力正常时是否本应产生效果。', certainty: compared ? 'automatic' as const : 'assisted' as const, actionIds: event.actionId ? [event.actionId] : [] }];
    });
  },
} };
