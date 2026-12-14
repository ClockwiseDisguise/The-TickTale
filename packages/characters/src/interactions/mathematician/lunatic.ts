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
        const key = `${record.night}:${record.actor}:${record.abilityInstanceId}`;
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
        const simulatedIntent = intent(simulated);
        const actualIntent = intent(actual);
        const declarations = [...simulated, ...actual];
        const missingSnapshot = declarations.some(record => !record.livingDemonSeats);
        const soleDemonSeats = new Set(declarations.flatMap(record => record.livingDemonSeats?.length === 1 ? record.livingDemonSeats : []));
        const changedSource = soleDemonSeats.size > 1
          || actual.some(record => record.livingDemonSeats?.length === 1 && record.livingDemonSeats[0] !== record.actor);
        const ambiguous = missingSnapshot || changedSource
          || declarations.some(record => record.livingDemonSeats?.length !== 1)
          || new Set(actual.map(record => record.actor)).size !== 1
          || new Set(actual.map(record => record.actionId)).size !== 1
          || new Set(simulated.map(record => record.actionId)).size !== 1;
        if (ambiguous || simulatedIntent === undefined || actualIntent === undefined) {
          evidence.push({ ruleId: 'mathematician-lunatic', seat: first.actor, certainty: 'assisted', actionIds,
            reason: missingSnapshot ? '旧日志缺少攻击声明时的真实恶魔快照，无法自动确定对应来源，请说书人核定。'
              : changedSource ? '攻击声明之间的真实恶魔来源发生变化，或攻击者与声明时的唯一恶魔来源不匹配，请说书人核定。'
              : ambiguous ? '同夜没有唯一真实恶魔或存在多次行动，无法自动确定疯子应对应的攻击，请说书人核定。'
              : '角色选择尚未确定玩家目标，或攻击声明不完整，请说书人核定疯子与真实恶魔的攻击是否不同。' });
        } else if (simulatedIntent !== actualIntent) {
          evidence.push({ ruleId: 'mathematician-lunatic', seat: first.actor, certainty: 'automatic', actionIds,
            reason: `疯子的选择是${simulatedIntent}，恶魔的选择是${actualIntent}。` });
        }
      }
      return evidence;
    },
  },
};
