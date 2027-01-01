import { journalRoleName } from '../../journalRendering';
import { seatName, seatShowsRole, subject } from '../../summaryText';
import { summarizeIdentityAndAlignment } from '../effects';
import { eventOf, eventsOf } from '../shared';
import type { ActionRule } from './context';

const lilMonstaCaretakingRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, result, entries, reader } = ctx;
  if (start?.abilityKey === 'caretaking' && start.role === 'lil-monsta') {
    const replies = eventsOf(entries, 'group-choice.resolved');
    if (replies.length && replies.every(item => typeof item.value === 'number')) {
      const proposals = replies.map(item => seatName(item.seat, reader) + '提议由' + seatName(Number(item.value), reader) + '照看');
      if (result?.outcome === 'effective' && result.targetSeat !== undefined) {
        const holder = seatName(result.targetSeat, reader);
        if (replies.every(item => item.value === result.targetSeat))
          return replies.map(item => seatName(item.seat, reader)).join('、') + '选定' + holder + '照看小怪宝。';
        proposals.push('说书人指定' + holder + '照看小怪宝');
      }
      return proposals.join('，') + '。';
    }
    if (replies.length) {
      const parts = replies.map(({ seat, value }) => seatName(seat, reader)
        + (value === 'yes' ? '接手照看小怪宝' : value === 'no' ? '拒绝照看小怪宝' : '未作答'));
      const pick = eventsOf(entries, 'ruling.made').find(item => item.rule === 'choosePlayer')?.answer;
      if (Array.isArray(pick) && typeof pick[0] === 'number') parts.push('说书人指定' + seatName(pick[0], reader) + '照看小怪宝');
      return parts.join('，') + '。';
    }
    if (result?.outcome === 'effective' && result.targetSeat !== undefined) {
      const assigned = eventsOf(entries, 'ruling.made').some(item => item.rule === 'choosePlayer');
      return (assigned ? '说书人指定' : '') + seatName(result.targetSeat, reader) + '照看小怪宝。';
    }
  }
  return undefined;
};

const lilMonstaKillNotChosenRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, entries } = ctx;
  if (start?.abilityKey === 'kill' && start.role === 'lil-monsta'
    && eventsOf(entries, 'ruling.made').some(item => item.rule === 'choosePlayer' && Array.isArray(item.answer) && !item.answer.length))
    return '说书人本夜未指定小怪宝杀人。';
  return undefined;
};

const bountyHunterRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { entries, reader } = ctx;
  const hunter = eventsOf(entries, 'ruling.made').find(item => item.role === 'bountyhunter' && item.rule === 'choosePlayer'
    && (item.abilityKey === 'turnEvil' || item.abilityKey === 'alignment' || item.abilityKey === 'decision'));
  if (hunter && Array.isArray(hunter.answer)) {
    const cause = hunter.abilityKey === 'turnEvil' ? '赏金猎人在场'
      : hunter.abilityKey === 'alignment' ? '哲学家获得赏金猎人能力' : '卡扎力分配后赏金猎人仍在场';
    if (!hunter.answer.length) return `${cause}，说书人未选择镇民变为邪恶。`;
    const [target] = hunter.answer;
    const change = eventsOf(entries, 'alignment.changed').find(item => item.seat === target && item.after === 'evil');
    if (change) return `${cause}，说书人指定${summarizeIdentityAndAlignment(entries, reader).join('')}`;
  }
  return undefined;
};

const deferredMarionetteRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, entries, reader } = ctx;
  const assignments = eventsOf(entries, 'identity.changed');
  if (start?.abilityKey === 'deferredMarionette') {
    const change = assignments.find(item => item.after === 'marionette');
    if (change) {
      const parts = [seatName(change.seat, { ...reader, eventRoles: undefined }) + '由' + journalRoleName(change.before) + '变为邪恶的提线木偶'];
      for (const { recipientSeat, actualMessage } of eventsOf(entries, 'information.received')) {
        if (recipientSeat === change.seat && actualMessage.type === 'identity')
          parts.push('认知身份仍为' + journalRoleName(actualMessage.role));
        if (actualMessage.type === 'playerRole' && actualMessage.role === 'marionette')
          parts.push(seatName(recipientSeat, reader) + '得知' + seatName(actualMessage.player.seat, { ...reader, eventRoles: undefined }) + '是提线木偶');
      }
      return parts.join('，') + '。';
    }
  }
  return undefined;
};

const plagueDoctorGrantRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, entries, reader, actorSeat } = ctx;
  const assignments = eventsOf(entries, 'identity.changed');
  if (start?.abilityKey === 'plagueDoctorGrant') {
    const rulings = eventsOf(entries, 'ruling.made');
    const chosen = rulings.find(event => event.rule === 'chooseRole')?.answer;
    if (typeof chosen === 'string' && ['baron', 'boomdandy', 'eviltwin', 'marionette'].includes(chosen)) {
      const pick = rulings.find(item => item.rule === 'choosePlayer')?.answer;
      const parts = [subject(actorSeat, start.role, reader) + '死亡后，说书人选择了' + journalRoleName(chosen)];
      if (Array.isArray(pick) && !pick.length) parts.push('本次无人换角');
      for (const change of assignments) {
        const prior = { ...reader, eventRoles: new Map(reader.eventRoles).set(change.seat, change.before) };
        parts.push(seatName(change.seat, prior) + '变为' + journalRoleName(change.after));
      }
      const partner = rulings.find(item => item.role === 'eviltwin' && item.rule === 'choosePlayer')?.answer;
      if (Array.isArray(partner) && typeof partner[0] === 'number') parts.push('对立双子为' + seatName(partner[0], reader));
      for (const { recipientSeat, actualMessage } of eventsOf(entries, 'information.received')) {
        if (actualMessage.type === 'identity' && !assignments.some(change =>
          change.seat === recipientSeat && change.after === actualMessage.role)) {
          parts.push(seatName(recipientSeat, reader) + '获知的身份为' + journalRoleName(actualMessage.role));
        }
        if (actualMessage.type === 'playerRole' && actualMessage.role === 'marionette') {
          parts.push(seatName(recipientSeat, reader) + '得知' + seatName(actualMessage.player.seat, { ...reader, eventRoles: undefined }) + '是提线木偶');
        }
      }
      return parts.join('，') + '。';
    }
  }
  return undefined;
};

const engineerPithagMutationRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, result, entries, reader, actorSeat } = ctx;
  const assignments = eventsOf(entries, 'identity.changed');
  const mutation = start?.role ?? eventOf(entries, 'choice.made')?.displayRole;
  if ((mutation === 'engineer' || mutation === 'pithag') && (!result || result.outcome === 'effective')) {
    const deliveries = eventsOf(entries, 'information.received').flatMap(item =>
      item.actualMessage.type === 'identity' ? [{ seat: item.recipientSeat, role: item.actualMessage.role }] : []);
    const consistent = deliveries.every(item => assignments.some(change => change.seat === item.seat && change.after === item.role));
    if (assignments.length && consistent) {
      const before = new Map(reader.eventRoles);
      for (const change of assignments) before.set(change.seat, change.before);
      const prior = { ...reader, eventRoles: before };
      const details = assignments.map(change => `${seatName(change.seat, prior)}变为${journalRoleName(change.after)}`);
      if (mutation === 'pithag' && assignments.length === 1 && assignments[0]!.after === 'damsel'
          && eventsOf(entries, 'interaction.applied').some(event => event.ruleId === 'pit-hag-damsel')) {
        const original = eventsOf(entries, 'choice.made').find(item => item.choiceKind === 'player')?.selection;
        if (original && 'seats' in original && original.seats[0] && original.seats[0] !== assignments[0]!.seat)
          return `${subject(actorSeat, mutation, prior)}原选${seatName(original.seats[0], prior)}，说书人改为让${details[0]}。`;
      }
      const takeover = eventsOf(entries, 'interaction.applied').some(event => event.ruleId === 'engineer-summoner');
      return `${subject(actorSeat, mutation, prior)}将${details.join('，将')}。${takeover ? '说书人接手召唤师能力。' : ''}`;
    }
    if (!assignments.length && deliveries.length) {
      const details = deliveries.map(({ seat, role }) => reader.eventRoles?.get(seat) === role
        ? seatName(seat, reader) : `${seatName(seat, reader)}（获知身份为${journalRoleName(role)}）`);
      return `${subject(actorSeat, mutation, reader)}为${details.join('、')}更换了角色。`;
    }
  }
  return undefined;
};

const assignMinionsRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, result, entries, reader, actorSeat } = ctx;
  const assignments = eventsOf(entries, 'identity.changed');
  if (start?.abilityKey === 'assignMinions' && assignments.length && result?.outcome === 'effective') {
    const details = assignments.map(change => {
      const prior = seatShowsRole(reader, change.seat, change.before) ? '' : `由${journalRoleName(change.before)}`;
      return `${seatName(change.seat, reader)}${prior}变为${journalRoleName(change.after)}`;
    });
    return `${subject(actorSeat, start.role, reader)}指定爪牙，${details.join('，')}。`;
  }
  return undefined;
};

const abilityGrantPairRule: ActionRule = ctx => {
  if (!ctx.reader.storyteller) return undefined;
  const { start, entries, reader } = ctx;
  const grants = eventsOf(entries, 'information.received').flatMap(item => item.actualMessage.type === 'abilityGrant'
    ? [{ ...item.actualMessage, seat: item.recipientSeat }] : []);
  const giver = grants.find(item => item.direction === 'given');
  const receiver = grants.find(item => item.direction === 'received');
  if (giver && receiver && grants.length === 2 && giver.role === receiver.role)
    return `${subject(giver.seat, start?.role, reader)}将${journalRoleName(giver.role)}的能力授予${seatName(receiver.seat, reader)}。`;
  return undefined;
};

export const storytellerRules: readonly ActionRule[] = [
  lilMonstaCaretakingRule,
  lilMonstaKillNotChosenRule,
  bountyHunterRule,
  deferredMarionetteRule,
  plagueDoctorGrantRule,
  engineerPithagMutationRule,
  assignMinionsRule,
  abilityGrantPairRule,
];
