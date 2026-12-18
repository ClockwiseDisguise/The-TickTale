import type { AttackRecord, InteractionRule, MalfunctionEvidence } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

function intent(records: readonly AttackRecord[]): string | undefined {
  if (records.some(record => record.kind === 'attack' && record.targets.length === 0)) return;
  const kinds = [...new Set(records.map(record => record.kind))];
  if (kinds.length !== 1) return;
  const targets = [...new Set(records.flatMap(record => record.targets))].sort((a, b) => a - b);
  if (kinds[0] !== 'attack' && targets.length) return;
  return targets.length ? targets.map(seat => `${seat}号`).join('、') : kinds[0] === 'charge' ? '蓄力' : '未攻击';
}

/** 比较当夜的原始攻击声明，保护、代死和最终死亡均不改写意图。 */
export const mathematicianLunatic: InteractionRule = {
  ...getInteractionDescription('mathematician-lunatic'),
  hooks: {
    async malfunctions(ctx) {
      if (ctx.ability.role !== 'mathematician') return [];
      const attacks = ctx.history.attacks.filter(record => record.day === ctx.clock.dayNumber && record.phase === 'night');
      const demons = new Set(ctx.scriptRoles.filter(role => role.team === 'demon').map(role => role.id));
      const lunatics = attacks.filter(record => record.mode === 'simulated' && record.actor !== ctx.self.seat
        && (record.abilityLineage ? record.abilityLineage.some(source => source.role === 'lunatic' && source.mode === 'actual') : record.sourceRole === 'lunatic'));
      const groups = new Map<string, AttackRecord[]>();
      for (const record of lunatics) {
        const key = `${record.night}:${record.actor}:${record.abilityInstanceId}:${record.actionId}`;
        groups.set(key, [...(groups.get(key) ?? []), record]);
      }
      const evidence: MalfunctionEvidence[] = [];
      for (const simulated of groups.values()) {
        const first = simulated[0]!;
        const actual = attacks.filter(record => record.night === first.night && record.mode === 'actual' && demons.has(record.role));
        const actionIds = [...new Set([...simulated, ...actual].map(record => record.actionId))];
        // 缺少声明只提示证据不足，绝不能自动把缺失视为未攻击或正常。
        if (!actual.length) {
          evidence.push({ ruleId: 'mathematician-lunatic', seat: first.actor, certainty: 'assisted', actionIds,
            reason: '缺少今晚恶魔的选择，请核对疯子和恶魔的攻击目标是否不同。' });
          continue;
        }
        const declarations = [...simulated, ...actual];
        const base = { ruleId: 'mathematician-lunatic', seat: first.actor, actionIds };
        const sources = new Set(first.livingDemonSeats);
        const declared = new Set(actual.map(record => record.actor));
        // One action may contain multiple strikes. Never combine two different actions
        // into a fictitious target set, or infer an attack from the death list.
        const actions = new Map<string, AttackRecord[]>();
        for (const record of actual) {
          const key = record.actor + ':' + record.actionId;
          actions.set(key, [...(actions.get(key) ?? []), record]);
        }
        const actualIntents = [...actions.values()].map(intent);
        const simulatedIntent = intent(simulated);
        let reason: string | undefined;
        if (declarations.some(r => !r.livingDemonSeats)) {
          reason = '旧日志缺少攻击声明时的真实恶魔快照，无法自动确定对应来源，请说书人核定。';
        } else if (declarations.some(r => r.livingDemonSeats!.length !== sources.size
          || r.livingDemonSeats!.some(seat => !sources.has(seat))) || actual.some(r => !sources.has(r.actor))) {
          reason = '攻击声明之间的真实恶魔来源发生变化或与攻击者不符，请说书人核定。';
        } else if (declared.size !== sources.size) {
          reason = '部分在场恶魔没有攻击声明，请核对疯子应对应的攻击。';
        } else if (!simulatedIntent || actualIntents.includes(undefined)) {
          reason = '目标未确定或攻击记录不完整，请核对攻击目标。';
        } else if (actualIntents.includes(simulatedIntent) && actualIntents.some(value => value !== simulatedIntent)) {
          reason = `疯子选择${simulatedIntent}，${[...actions.values()].map((rows, i) => rows[0]!.actor + '号恶魔选择' + actualIntents[i]).join('，')}。请核对本次对应的攻击。`;
        }
        if (reason) evidence.push({ ...base, certainty: 'assisted', reason });
        else evidence.push({ ...base, certainty: actualIntents.includes(simulatedIntent) ? 'normal' : 'automatic',
          reason: `疯子的选择是${simulatedIntent}，恶魔的选择是${[...new Set(actualIntents)].join('或')}。` });
      }
      return evidence;
    },
  },
};
