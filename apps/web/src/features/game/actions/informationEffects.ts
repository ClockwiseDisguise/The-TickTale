import { gameInformationSchema, journalEventSchema, type GameInformation, type InformationOption, type InformationPlanForm } from '@ticktale/core';
import type { ActionCardDto } from '@ticktale/protocol';
import { informationOverrideNote as atheistNote } from '../atheist/information';
import { tableInformationNote } from '../table-extras/information';

export function informationOverrideNote(reference: unknown, questionType?: string) {
  return tableInformationNote(reference) ?? atheistNote(reference, questionType);
}

type HostCard = Extract<ActionCardDto, { viewer: 'storyteller' }>;
type Change = InformationPlanForm['registrationVariants'][number]['changes'][number];
type Name = (seat: number) => string;
type RoleName = (id: string) => string;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const teamName = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇角色' };

/** Match the unmodified reading against the actual choices, independently of the selected registration. */
export function truthfulPlanOption(options: readonly InformationOption[], raw: unknown): InformationOption | undefined {
  if (options.length < 2) return;
  const reference = record(raw);
  const truth = gameInformationSchema.safeParse(reference.truth);
  if (!truth.success) return;
  switch (truth.data.type) {
    case 'qintianjianDirection': case 'shugenjaDirection': case 'choirboyDemon':
      // Older plans also stored the first of several possible answers as "truth".
      if (reference.truthCount !== 1) return;
      break;
    case 'demonAmongTwo': case 'sameAlignment': case 'demonVoted': case 'yinlurenHit': case 'zhifuDeath': case 'minionNominated':
    case 'evilNeighborPairs': case 'evilNeighborCount': case 'demonMinionDistance': case 'deadEvilCount':
    case 'wokeCount': case 'jugglerCount': case 'villageIdiotAlignment':
    case 'playerRole': case 'executedRole': case 'noExecutionToday':
    case 'noTownsfolk': case 'noOutsiders': case 'noMinions': case 'yishiAnswer':
      break;
    default: return;
  }
  const key = JSON.stringify(truth.data);
  return options.find(({ message }) => message.type === truth.data.type && JSON.stringify(gameInformationSchema.parse(message)) === key);
}

/** The policy determines the constraint. A status alone never does. */
export function informationConstraint(policy: unknown, message: GameInformation | undefined, role: string,
  impairment?: unknown, alignment?: unknown): string | undefined {
  const team = alignment === 'good' ? '善良阵营' : alignment === 'evil' ? '邪恶阵营' : '渔夫所在的阵营';
  if (policy === 'unhelpful') return `涡流在场，这条建议不能帮助${team}获胜。`;
  if (policy === 'niangjiushi') return '酿酒师已指定这次告知的内容。';
  if (policy === 'xionghaizi') return '熊孩子选中了这个角色，这次必须给出错误信息。';
  const numeric = message && 'count' in message;
  const subjective = message && ('question' in message || message.type === 'generalAdvantage' || message.type === 'highPriestessPlayer');
  if (policy === 'false' || policy === 'vortox') {
    if (subjective) return '涡流在场，这次必须给出与判断不同的答案。';
    return `涡流在场，这次必须给出错误的${numeric ? '数字' : '信息'}。`;
  }
  if (policy !== 'unrestricted' && policy !== 'malady') return;
  const cause = impairment === 'poisoned' ? `${role}中毒，` : impairment === 'drunk' ? '该玩家醉酒，'
    : impairment === 'simulated' ? '该玩家并未真正拥有这项能力，' : '';
  if (message?.type === 'fishermanAdvice' || alignment) return `${cause}这条建议不必有助于${team}获胜。`;
  if (subjective) return `${cause}这次告知的答案可以与判断相同或不同。`;
  if (impairment === 'drunk') return '该玩家醉酒，本次可以给出错误信息。';
  return `${cause}这次可以给出任意可选${numeric ? '数字' : '信息'}。`;
}

function resultLabel(message: GameInformation): string | undefined {
  if ('count' in message) return String(message.count);
  if (message.type === 'sameAlignment') return message.yes ? '相同' : '不同';
  if (message.type === 'demonAmongTwo') return message.yes ? '有' : '无';
  if (message.type === 'villageIdiotAlignment') return message.alignment === 'good' ? '善良' : '邪恶';
  if (message.type === 'qintianjianDirection') return message.direction === 'equal' ? '等距' : message.direction === 'clockwise' ? '顺时针' : '逆时针';
  if (message.type === 'shugenjaDirection') return message.direction === 'clockwise' ? '顺时针' : '逆时针';
}

function registrationText(change: Change, message: GameInformation, roleName: RoleName, name: Name): string {
  const byTeam = change.reading === 'team' || ['demonAmongTwo', 'demonMinionDistance', 'balloonistPlayer', 'knightPlayers'].includes(message.type);
  const as = change.reading === 'alignment' ? change.alignment === 'good' ? '善良' : '邪恶'
    : byTeam ? teamName[change.team]
    : roleName(change.role);
  const source = message.type === 'demonMinionDistance' && change.role === 'summoner' ? '（召唤师）' : '';
  return `${name(change.targetSeat)}${source}被视为${as}`;
}

function matchesChanges(expected: unknown, changes: readonly Change[]): boolean {
  return Array.isArray(expected) && expected.length === changes.length && expected.every(value => {
    const match = record(value);
    return changes.some(change => change.targetSeat === match.targetSeat && change.reading === match.reading && change.purpose === match.purpose
      && change.role === match.role && change.team === match.team && change.alignment === match.alignment);
  });
}

/** Use the selected variant or the committed readings, never the union of alternatives. */
function planEffects(reference: Record<string, unknown>, policy: unknown, role: string, example: GameInformation | undefined,
  selected: GameInformation | undefined, changes: readonly Change[], roleName: RoleName, name: Name): string[] {
  const constraint = informationOverrideNote({ ...reference, reason: policy }) ?? informationConstraint(policy, example, role, reference.impairment);
  const result = constraint ? [constraint] : [];
  if (reference.conflictingBrew) result.push('酿酒师指定的值与错误信息要求冲突，本次未采用该值。');
  if (!selected || policy === 'malady') return result;
  if (selected.type === 'wokeCount' && Array.isArray(reference.expectedWakes)) {
    const expected = reference.expectedWakes.filter((seat): seat is number => typeof seat === 'number');
    const count = record(reference.truth).count;
    if (expected.length && (policy === 'information' || policy === 'vortox' && typeof count === 'number' && selected.count === count - expected.length)) {
      result.push(`${expected.map(name).join('、')}预计今晚稍后会因自身能力醒来，计入实际夜醒人数。`);
    }
  }
  const registered = reference.registeredKillers;
  if (selected.type === 'demonKillerAmongTwo' && policy === 'information' && typeof reference.killerSeat === 'number'
    && Array.isArray(registered) && !selected.players.some(player => player.seat === reference.killerSeat)) {
    const seats = selected.players.filter(player => registered.includes(player.seat));
    if (seats.length) result.push(`${seats.map(player => name(player.seat)).join('、')}这次被视为恶魔，因此可以告知这两名玩家。`);
  }
  const herring = reference.decisiveRedHerring;
  if (typeof herring === 'number' && selected.type === 'demonAmongTwo' && selected.yes
    && selected.players.some(player => player.seat === herring) && !changes.some(change => change.team === 'demon')) {
    result.push(`${name(herring)}是干扰项，这次结果由“无”变为“有”。`);
  }
  if (!changes.length) return result;
  const truth = gameInformationSchema.safeParse(reference.truth);
  const from = truth.success && truth.data.type === selected.type ? resultLabel(truth.data) : undefined;
  const to = resultLabel(selected);
  // An older plan may prove a changed single-valued result, but its first
  // example cannot establish that a player or a combination was unavailable.
  const key = JSON.stringify(gameInformationSchema.parse(selected));
  const changed = Array.isArray(reference.registrationResults) ? reference.registrationResults.some(value => {
    const parsed = gameInformationSchema.safeParse(value);
    return parsed.success && JSON.stringify(parsed.data) === key;
  }) : policy === 'information' && selected.type !== 'shugenjaDirection' && from && to && from !== to;
  if (!changed) return result;
  const factors = Array.isArray(reference.registrationFactors) && reference.registrationFactors.find(value => {
    const factor = record(value);
    const parsed = gameInformationSchema.safeParse(factor.message);
    return parsed.success && JSON.stringify(parsed.data) === key && matchesChanges(factor.changes, changes);
  });
  const seats = record(factors).seats;
  const relevant = Array.isArray(seats) ? changes.filter(change => seats.includes(change.targetSeat)) : changes;
  if (!relevant.length) return result;
  const readings = [...new Set(relevant.map(change => registrationText(change, selected, roleName, name)))].join('、');
  if (policy === 'vortox') result.push(`${readings}，这条信息因此为假。`);
  else if (from && to && from !== to) result.push(`${readings}，这次结果由“${from}”变为“${to}”。`);
  else result.push(`${readings}，因此可以告知这条信息。`);
  return result;
}

export function informationPlanEffects(form: InformationPlanForm, raw: unknown, option: InformationOption | undefined, variantId: string | undefined,
  role: string, roleName: RoleName, name: Name): string[] {
  const reference = record(raw);
  const variant = variantId && option?.registrationVariantIds.includes(variantId)
    ? form.registrationVariants.find(value => value.id === variantId)
    : option?.registrationVariantIds.length === 0 && form.registrationVariants.length === 1 ? form.registrationVariants[0] : undefined;
  const exempt = Array.isArray(reference.exemptVariants) && (!variant || reference.exemptVariants.some(item => record(item).id === variant.id));
  return planEffects(reference, exempt ? undefined : reference.reason, role, option?.message ?? form.plan.options[0]?.message,
    option?.message, variant?.changes ?? [], roleName, name);
}

/** Return undefined for unrelated cards. The active editors supply their own effects. */
export function informationHistoryEffects(card: HostCard, roleName: RoleName, name: Name): string[] | undefined {
  const details = card.storytellerDetails;
  const type = details.questionType;
  const override = informationOverrideNote(details.reference, type);
  if (override && type !== 'informationPlan') return [override];
  if (type === 'informationPlanFilter') return [];
  if (type === 'choosePlayer') {
    // The room copies the final resolution onto every earlier choice in the
    // action. A restriction on the answer did not invalidate the target pick.
    const actual = journalEventSchema.safeParse(details.actualResult);
    if (actual.success && actual.data.type === 'action.resolved' && actual.data.referenceMessage) return [];
    return;
  }
  if (type !== 'informationPlan' && type !== 'subjectiveInformation' && type !== 'fishermanAdvice') return;
  if (card.content.type !== 'information') return [];
  const message = card.content.message;
  const reference = record(details.reference);
  const role = roleName(details.sourceRoleId ?? card.displayRoleId ?? '');
  const actual = journalEventSchema.safeParse(details.actualResult);
  const resolved = actual.success && actual.data.type === 'action.resolved' ? actual.data : undefined;
  if (type !== 'informationPlan') {
    const hint = details.specialHints?.find(value => value.startsWith('本次信息政策：'))?.slice('本次信息政策：'.length);
    const policy = reference.reason ?? hint ?? reference.truthPolicy ?? (resolved?.reason === 'vortox' ? type === 'fishermanAdvice' ? 'unhelpful' : 'false'
      : resolved?.reason === 'impaired' ? 'unrestricted' : undefined);
    const note = informationConstraint(policy, message, role, reference.impairment, reference.alignment);
    return note ? [note] : [];
  }
  const registrations = Array.isArray(details.registration) ? details.registration : [details.registration];
  const changes = registrations.flatMap((value): Change[] => {
    const event = journalEventSchema.safeParse(value);
    if (!event.success || event.data.type !== 'registration.resolved') return [];
    const { reading, seat, after, before, query } = event.data;
    if (reading === 'status' || !('role' in after) || !('role' in before)) return [];
    if (before[reading] === after[reading] && (reading !== 'role' || before.team === after.team)) return [];
    return [{ targetSeat: seat, reading, purpose: query?.purpose, ...after }];
  });
  const exempt = Array.isArray(reference.exemptVariants) && reference.exemptVariants.some(item => matchesChanges(record(item).changes, changes));
  const policy = exempt ? undefined : reference.reason;
  return planEffects(reference, policy, role, message, message, changes, roleName, name);
}
