import { journalEventSchema } from '@ticktale/core';
import type { ActionCardDto } from '@ticktale/protocol';
import { informationHistoryEffects } from './informationEffects';

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const deviationPolicyText: Readonly<Record<string, string>> = {
  unrestricted: '该玩家当前醉酒或中毒，可自由告知信息',
  false: '涡流在场，本次必须告知错误信息',
  bothFalse: '涡流在场，本次两条信息均须为假',
  unhelpful: '该玩家当前受异常影响，建议须无助于获胜',
};

/** A confirmation describes this specific action, never every status on its actor or target. */
export function confirmationEffect(preview: Record<string, unknown>, name: (seat: number) => string, role: (id: string) => string): string | undefined {
  if (preview.outcome === 'passed') return;
  const operation = preview.action;
  const protectedTarget = preview.state === 'knownProtected' || (preview.state === undefined && preview.protected === true);
  if (operation === 'transform' && typeof preview.originalTarget === 'number' && Array.isArray(preview.targets)
    && typeof preview.targets[0] === 'number' && preview.originalTarget !== preview.targets[0] && !preview.impaired) {
    return `麻脸巫婆原选了${name(preview.originalTarget)}，你改选了${name(preview.targets[0])}。`;
  }
  if (operation === 'liveOrDie' && typeof preview.threeGood === 'boolean') {
    return preview.threeGood ? '主谋仍存活。三人都选生，邪恶获胜。只要一人选死，善良获胜。'
      : '主谋仍存活，但所选三人中有邪恶玩家，即使三人都选生也由善良获胜。';
  }
  if (operation === 'nightBenefit') {
    if (!preview.matched) return;
    if (!preview.eligible) return '这名玩家不符合本次选择条件，能力不会触发。';
    if (!preview.impaired && typeof preview.role === 'string') {
      const subject = role(preview.role);
      if (preview.lethal && protectedTarget) return protectionText(preview, name, role);
      if (preview.targetEffective === false) return preview.lethal
        ? `${subject}即使因此死亡，也无法获得额外的提名和投票机会。`
        : `${subject}的能力受到了干扰，无法正常生效。`;
      return;
    }
  }
  const malady = preview.poisoned ? '中毒' : preview.drunk ? '醉酒' : undefined;
  if (operation === 'recognition-blocked' && preview.sourceRole === 'poppygrower') return '罂粟种植者在场，今晚恶魔和爪牙无法相认。';
  if (operation === 'accept-nomination') {
    if (preview.nomineeRole !== 'virgin' || !malady || preview.alive === false || preview.remaining === 0 || preview.blockedExecution === false) return;
    return `贞洁者${malady}，这次提名不会让提名者被立即处决。`;
  }
  if (preview.ability === 'slayer') {
    if (preview.role && preview.role !== 'slayer') return '该玩家不具备猎手能力，本次射击不会生效。';
    if (preview.alive === false || preview.remaining === 0) return '猎手当前无法使用能力，本次射击不会生效。';
    if (malady) return `猎手已${malady}，本次射击不会生效。`;
    return;
  }
  // For selfDrunk, "drunk" is the player's choice. Only the independent impairment can block it.
  if (preview.impaired === true) {
    if (preview.impairment === 'simulated') return '该玩家并未真正拥有这项能力，这次选择不会生效。';
    const cause = preview.impairment === 'poisoned' ? '中毒' : preview.impairment === 'drunk' ? '醉酒' : undefined;
    return cause ? `该玩家${cause}，这次${operation === 'assassinate' ? '刺杀' : '行动'}不会生效。` : '该玩家受醉酒、中毒或伪装影响，本次行动无效。';
  }
  if (operation === 'poison') {
    if (protectedTarget) return '目标不受这次下毒影响，不会中毒。';
    const guard = preview.checkHeshang ? '若和尚本夜仍可拦截，群体中毒延至黎明重新判定。' : '';
    const change = preview.checkWudaozhe ? '悟道者受到影响时，先处理换角，再结算中毒。' : '';
    return guard + change || undefined;
  }
  if (operation === 'inebriate') return protectedTarget ? '目标不受这次能力影响，不会醉酒。' : undefined;
  if (operation !== 'kill' && operation !== 'kill-character' && operation !== 'settle-poison' && operation !== 'assassinate') return;
  if (protectedTarget) return protectionText(preview, name, role);
}

function protectionText(preview: Record<string, unknown>, name: (seat: number) => string, role: (id: string) => string) {
  const sources = Array.isArray(preview.reasons) ? preview.reasons.flatMap(reason => {
    const source = record(reason);
    return typeof source.sourceSeat === 'number' && typeof source.roleId === 'string'
      ? [`${name(source.sourceSeat)}（${role(source.roleId)}）`] : [];
  }) : [];
  return sources.length ? `目标受到${sources.join('、')}保护，本次不会死亡。` : '目标当前受到保护，本次不会死亡。';
}

/** Only report factors that cause or caused this action to deviate from its normal outcome. */
export function storytellerDetails(card: Extract<ActionCardDto, { viewer: 'storyteller' }>, roleName: (id: string) => string, name: (seat: number) => string): string[] {
  const information = informationHistoryEffects(card, roleName, name);
  if (information) return information;
  const details = card.storytellerDetails;
  const result: string[] = [];
  const reference = record(details.reference);

  const actual = journalEventSchema.safeParse(details.actualResult);
  // A recorded outcome takes precedence over a prediction made before the choice.
  if (details.questionType === 'confirmation' && (!actual.success || actual.data.type === 'ruling.made')) {
    const effect = confirmationEffect(reference, name, roleName);
    if (effect) result.push(effect);
  }
  if (actual.success) {
    const event = actual.data;
    if (event.type === 'action.resolved') {
      if (event.reason === 'impaired' && event.outcome === 'ineffective' && card.content.type !== 'information') {
        const cause = confirmationEffect(reference, name, roleName);
        if (cause) result.push(cause);
        else if (reference.action !== 'nightBenefit') result.push('该玩家受醉酒或中毒影响，本次行动无效。');
      } else if (event.reason === 'vortox' && !details.specialHints?.some(hint => hint.startsWith('本次信息政策：'))) {
        result.push('涡流在场，本次必须告知错误信息');
      }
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
    const policyMatch = /^本次信息政策：(\w+)$/.exec(hint);
    if (policyMatch) {
      const mapped = deviationPolicyText[policyMatch[1]!];
      if (mapped) result.push(mapped);
    }
  }

  return [...new Set(result)];
}
