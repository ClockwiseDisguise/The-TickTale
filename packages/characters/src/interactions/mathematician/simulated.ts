import type { InteractionRule, MalfunctionEvidence, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { characterName } from '../../define-character.js';
import { informationEqual } from '../../validation/fake-info.js';

// A single direct Imp attack has no additional lasting effect. Compare the chosen ward
// with the attempted attack and the actual death. Redirection and incomplete data stay open.
function monkResult(ctx: PluginContext, ward: number): Pick<MalfunctionEvidence, 'certainty' | 'reason'> | undefined {
  const { attacks, deaths, resolutions } = ctx.history;
  const night = attacks.filter(a => a.mode === 'actual' && a.night === ctx.clock.nightNumber);
  const attack = night[0];
  if (night.length !== 1 || attack?.role !== 'imp' || attack.kind !== 'attack' || attack.targets.length !== 1
    || attack.livingDemonSeats?.length !== 1 || attack.livingDemonSeats[0] !== attack.actor) return;
  const target = attack.targets[0]!;
  const death = deaths.find(d => d.day === ctx.clock.dayNumber && d.phase === 'night' && d.seat === target
    && d.tags.includes('demon-ability') && !d.tags.includes('pierce'));
  if (!death || !resolutions.some(r => r.actionId === attack.actionId && r.targetSeat === target && r.outcome === 'effective' && r.deathOutcome === 'killed')) return;
  return ward === target
    ? { certainty: 'automatic', reason: `酒鬼以为自己是僧侣，保护的${ward}号仍被小恶魔直接杀死。` }
    : { certainty: 'normal', reason: `酒鬼保护了${ward}号，小恶魔实际攻击了${target}号。` };
}

/** Compare what this instance actually sent. A normal miss or a pass needs no ruling. */
export function simulatedMalfunctions(source: 'drunk' | 'marionette' | 'wudaozhe'): InteractionRule {
  const rule = getInteractionDescription(source === 'wudaozhe' ? 'wudaozhe-mathematician' : `mathematician-${source}`);
  return { ...rule, hooks: {
    async malfunctions(ctx) {
      if (ctx.ability.role !== 'mathematician') return [];
      const evidence: MalfunctionEvidence[] = [];
      for (const event of ctx.history.resolutions) {
        if (event.day !== ctx.clock.dayNumber || event.actor === ctx.self.seat || event.mode !== 'simulated') continue;
        const matches = event.abilityLineage?.some(entry => entry.role === source && entry.mode === 'actual') ?? (event.sourceRole === source);
        if (!matches) continue;
        const { referenceMessage, actualMessage } = event;
        const ability = characterName(event.role) ?? '所认知角色';
        const actor = source === 'drunk' ? '酒鬼' : source === 'wudaozhe' ? '悟道者' : '提线木偶';
        const base = { ruleId: rule.id, seat: event.actor, actionIds: event.actionId ? [event.actionId] : [] };
        if (referenceMessage && actualMessage) {
          if (informationEqual(referenceMessage, actualMessage)) {
            if (source !== 'marionette') evidence.push({ ...base, certainty: 'normal', reason: '实收信息与正常结果相同。' });
            continue;
          }
          const detail = 'count' in referenceMessage && 'count' in actualMessage
            ? `正常应得 ${referenceMessage.count}，实际得到 ${actualMessage.count}` : '得到的信息与正常结果不同';
          evidence.push({ ...base, certainty: 'automatic', reason: `${actor}以为自己是${ability}，${detail}。` });
        } else if (event.outcome === 'ineffective' || event.reason === 'simulated' || event.reason === 'impaired') {
          if (source === 'drunk' && event.role === 'monk' && event.phase === 'night' && event.targetSeat !== undefined) {
            const result = monkResult(ctx, event.targetSeat);
            if (result) { evidence.push({ ...base, ...result }); continue; }
          }
          const detail = actualMessage || referenceMessage ? '这次信息与正常结果是否不同？' : '这次行动正常时应当生效吗？';
          evidence.push({ ...base, certainty: 'assisted', reason: `${actor}以为自己是${ability}，${detail}` });
        }
      }
      return evidence;
    },
  } };
}
