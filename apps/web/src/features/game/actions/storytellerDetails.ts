import { journalEventSchema } from '@ticktale/core';
import type { ActionCardDto } from '@ticktale/protocol';
import { registrationClause } from '../journal/summaryText';

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const deviationPolicyText: Readonly<Record<string, string>> = {
  unrestricted: '该玩家当前醉酒或中毒，可自由告知信息',
  false: '涡流生效中，本次必须告知错误信息',
  bothFalse: '涡流生效中，本次两条信息均须为假',
  unhelpful: '该玩家当前受异常影响，建议须无助于获胜',
};

/** Only report factors that cause or caused this action to deviate from its normal outcome. */
export function storytellerDetails(card: Extract<ActionCardDto, { viewer: 'storyteller' }>, roleName: (id: string) => string, name: (seat: number) => string): string[] {
  const details = card.storytellerDetails;
  const result: string[] = [];
  const reference = record(details.reference);

  if (reference.drunk === true) result.push('该玩家当前醉酒，能力不会正常生效');
  else if (reference.poisoned === true) result.push('该玩家当前中毒，能力不会正常生效');
  else if (reference.impaired === true) result.push('该玩家受醉毒或伪装影响，能力不会正常生效');
  if (typeof reference.redHerringSeat === 'number') {
    result.push(reference.redHerringSelected
      ? `${name(reference.redHerringSeat)}是占卜师的干扰项，本次会被视为恶魔`
      : `占卜师的干扰项是${name(reference.redHerringSeat)}`);
  }

  const actual = journalEventSchema.safeParse(details.actualResult);
  if (!actual.success && Array.isArray(reference.interferenceSources)) {
    for (const source of reference.interferenceSources) {
      const item = record(source);
      if (typeof item.seat === 'number' && typeof item.roleId === 'string') {
        result.push(`${name(item.seat)}（${roleName(item.roleId)}）可能干扰本次结果`);
      }
    }
  }

  const registrations = Array.isArray(details.registration) ? details.registration : details.registration ? [details.registration] : [];
  for (const value of registrations) {
    const parsed = journalEventSchema.safeParse(value);
    if (parsed.success && parsed.data.type === 'registration.resolved'
      && JSON.stringify(parsed.data.before) !== JSON.stringify(parsed.data.after)) {
      result.push(registrationClause(parsed.data, { storyteller: true }, true));
    }
  }

  if (actual.success) {
    const event = actual.data;
    if (event.type === 'action.resolved') {
      if (event.reason === 'impaired') result.push('该玩家受醉酒或中毒影响，能力未生效');
      else if (event.reason === 'vortox') result.push('涡流生效中，本次必须告知错误信息');
    } else if (event.type === 'death.resolved') {
      if (event.outcome === 'prevented') {
        for (const source of event.preventedBy ?? []) result.push(`${source.seat === null ? '说书人' : name(source.seat)}（${roleName(source.role)}）的保护阻止了${name(event.seat)}死亡`);
        if (!event.preventedBy?.length) result.push(`${name(event.seat)}受到保护，本次不会死亡`);
      } else if (event.outcome === 'killed') {
        for (const source of event.bypassedPreventions ?? []) result.push(`本次死亡穿透了${source.seat === null ? '说书人' : name(source.seat)}（${roleName(source.role)}）的保护`);
      }
    }
  }

  for (const hint of details.specialHints ?? []) {
    if (actual.success && actual.data.type === 'death.resolved' && /能力阻止了/.test(hint)) continue;
    const policyMatch = /^本次信息政策：(\w+)$/.exec(hint);
    if (policyMatch) {
      const mapped = deviationPolicyText[policyMatch[1]!];
      if (mapped) result.push(mapped);
      continue;
    }
    result.push(hint);
  }

  return [...new Set(result)];
}
