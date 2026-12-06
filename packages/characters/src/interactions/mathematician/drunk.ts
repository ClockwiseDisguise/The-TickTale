import type { InteractionRule, MalfunctionEvidence } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { informationEqual } from '../../validation/fake-info.js';

/** 模拟信息的参考值与实际值是证据；醉酒身份和失效标志本身不是计数。 */
export const mathematicianDrunk: InteractionRule = {
  ...getInteractionDescription('mathematician-drunk'),
  hooks: {
    async malfunctions(ctx) {
      if (ctx.ability.role !== 'mathematician') return [];
      const evidence: MalfunctionEvidence[] = [];
      for (const event of ctx.history.resolutions) {
        if (event.day !== ctx.clock.dayNumber || event.actor === ctx.self.seat
          || event.mode !== 'simulated'
          || !(event.abilityLineage ? event.abilityLineage.some(source => source.role === 'drunk' && source.mode === 'actual') : event.sourceRole === 'drunk')) continue;
        const actionIds = event.actionId ? [event.actionId] : [];
        if (event.referenceMessage && event.actualMessage) {
          if (!informationEqual(event.referenceMessage, event.actualMessage)) evidence.push({
            ruleId: 'mathematician-drunk', seat: event.actor, certainty: 'automatic', actionIds,
            reason: '酒鬼所认为拥有的能力给出的信息与正常参考信息不同。',
          });
        } else if (event.outcome === 'ineffective' || event.outcome === 'noChange') {
          evidence.push({ ruleId: 'mathematician-drunk', seat: event.actor, certainty: 'assisted', actionIds,
            reason: '酒鬼的模拟能力没有信息对照；请核定正常能力是否本应产生效果，不能仅因酒鬼身份或失效状态计数。' });
        }
      }
      return evidence;
    },
  },
};
