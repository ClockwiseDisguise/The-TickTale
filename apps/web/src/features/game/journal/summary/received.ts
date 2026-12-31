import type { JournalEntry } from '@ticktale/core';
import { visitSummary } from '../../table-extras/summary';
import { amnesiacSummary, isAmnesiacInformation } from '../../amnesiac/copy';
import { journalRoleName } from '../journalRendering';
import { rolesAt, teamRecognitionText } from '../journalOpening';
import {
  artistAnswerLabel, combinedChoicesClause, compactEntry, factionName, informationText,
  joinList, joinNames, joinSubjects, seatName, seatShowsRole, subject, type JournalReader,
} from '../summaryText';
import {
  actionActor, compactReceipt, eventOf, eventsOf, informationActor, selectedMessageTargets, type EventOf,
} from './shared';

export function recognitionSummary(entries: JournalEntry[], reader: JournalReader, history: readonly JournalEntry[], start = eventOf(entries, 'action.started')): string {
  const receipts = eventsOf(entries, 'information.received');
  const evilRec = receipts.find((item): item is EventOf<'information.received'> & { actualMessage: Extract<EventOf<'information.received'>['actualMessage'], { type: 'evilRecognition' }> } =>
    item.actualMessage.type === 'evilRecognition');
  const bluffsRec = receipts.find((item): item is EventOf<'information.received'> & { actualMessage: Extract<EventOf<'information.received'>['actualMessage'], { type: 'demonBluffs' }> } =>
    item.actualMessage.type === 'demonBluffs');

  if (reader.selfSeat !== undefined && !reader.storyteller) {
    const ownReceipts = receipts.filter(item => item.recipientSeat === reader.selfSeat);
    if (ownReceipts.length > 1) {
      return `你得知，${ownReceipts.map(item => informationText(item.actualMessage, reader.selfSeat, reader, item.displayRole)).join('；')}。`;
    }
    const single = entries.find(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === reader.selfSeat);
    if (single) return compactEntry(single, reader);
  }

  // Keep each recipient's authorized candidate list; another audience may have a different projection.
  if (receipts.some(item => item.actualMessage.type === 'teamRecognition')) {
    if (reader.storyteller) return teamRecognitionText(receipts, rolesAt(history, reader, entries[0]!.seq), reader);
    const byMessage = new Map<string, number[]>();
    for (const item of receipts) {
      const text = informationText(item.actualMessage, item.recipientSeat, reader, item.displayRole);
      const seats = byMessage.get(text) ?? [];
      if (!seats.includes(item.recipientSeat)) seats.push(item.recipientSeat);
      byMessage.set(text, seats);
    }
    return [...byMessage].map(([text, seats]) => `${joinNames(seats, reader)}得知，${text}。`).join('');
  }

  const actorSeat = entries.find(entry => entry.actorSeat !== undefined)?.actorSeat ?? evilRec?.recipientSeat ?? bluffsRec?.recipientSeat;
  if ((start?.role === 'lunatic' || !start && evilRec && seatShowsRole(reader, evilRec.recipientSeat, 'lunatic')) && (evilRec || bluffsRec)) {
    const minions = evilRec?.actualMessage.minions.map(player => player.seat) ?? [];
    const bluffs = bluffsRec?.actualMessage.bluffs ?? [];
    const parts = [
      evilRec ? (minions.length ? `假爪牙为${joinNames(minions, reader)}` : '无假爪牙') : '',
      bluffs.length ? `假伪装角色为${bluffs.map(journalRoleName).join('、')}` : '',
    ].filter(Boolean);
    return `${subject(actorSeat, 'lunatic', reader)}收到假邪恶互认（${parts.join('；')}）。`;
  }

  if (evilRec) {
    const demonSeat = evilRec.actualMessage.demon.seat;
    const roles = rolesAt(history, reader, entries[0]!.seq);
    if (start?.role && !start.system && !roles.has(demonSeat)) roles.set(demonSeat, start.role);
    const label = (seat: number) => {
      const role = roles.get(seat);
      return seatName(seat, reader) + (role && !reader.eventRoles?.has(seat) ? `（${journalRoleName(role)}）` : '');
    };
    const minions = evilRec.actualMessage.minions.map(player => player.seat);
    const mutual = minions.length && [demonSeat, ...minions].every(seat =>
      receipts.some(item => item.recipientSeat === seat && item.actualMessage.type === 'evilRecognition'));
    const team = mutual ? `${joinList([demonSeat, ...minions].map(label))}互认`
      : `${label(demonSeat)}是恶魔，${minions.length ? `爪牙是${joinList(minions.map(label))}` : '本局没有爪牙'}`;
    const bluffs = bluffsRec?.actualMessage.bluffs;
    return bluffs?.length ? `${team}，恶魔可以伪装成${bluffs.map(journalRoleName).join('、')}。` : `${team}。`;
  }

  if (bluffsRec && reader.storyteller) {
    const source = start?.role === 'snitch' ? entries.find(item => item.event.type === 'action.started')?.actorSeat : undefined;
    const prefix = source === undefined ? '' : `因${subject(source, start?.role, reader)}的能力，`;
    return prefix + teamRecognitionText(receipts, rolesAt(history, reader, entries[0]!.seq), reader);
  }
  if (bluffsRec) {
    const bluffs = bluffsRec.actualMessage.bluffs;
    const role = start?.system ? rolesAt(history, reader, entries[0]!.seq).get(bluffsRec.recipientSeat) : start?.role;
    return `${subject(bluffsRec.recipientSeat, role, reader)}得知，${bluffs.length ? `伪装角色是${bluffs.map(journalRoleName).join('、')}` : '未获提供伪装角色'}。`;
  }
  return entries.map(entry => compactEntry(entry, reader)).join('');
}

export function receivedSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string | undefined {
  const text = primaryReceivedSummary(entries, history, reader);
  if (!text) return;
  const actorSeat = actionActor(entries, history);
  const receipts = entries.filter((entry): entry is JournalEntry & { event: EventOf<'information.received'> } => entry.event.type === 'information.received');
  const hasOwnReceipt = actorSeat !== undefined && receipts.some(entry => entry.event.recipientSeat === actorSeat);
  const sideNotices = hasOwnReceipt ? receipts.filter(entry => entry.event.recipientSeat !== actorSeat).map(entry => compactReceipt(entry, reader, actorSeat)).join('') : '';
  const resultEntry = entries.find(entry => entry.event.type === 'action.resolved');
  const result = resultEntry?.event;
  const outcome = !hasOwnReceipt && result?.type === 'action.resolved' && !['effective', 'passed'].includes(result.outcome)
    ? compactEntry(resultEntry!, reader) : '';
  return `${text}${sideNotices}${outcome}`;
}

function primaryReceivedSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string | undefined {
  const allReceipts = entries.filter((entry): entry is JournalEntry & { event: EventOf<'information.received'> } => {
    const { event } = entry;
    if (event.type !== 'information.received') return false;
    if (reader.selfSeat === undefined && event.actualMessage.type === 'alignment') {
      const { alignment } = event.actualMessage;
      if (entries.some(({ event: other }) => other.type === 'alignment.changed'
        && other.seat === event.recipientSeat && other.after === alignment)) return false;
    }
    if (reader.selfSeat === undefined && event.channel === 'setup' && event.actualMessage.type === 'identity') {
      const recipient = event.recipientSeat;
      if (entries.some(other =>
        (other.event.type === 'identity.changed' && other.event.seat === recipient) ||
        (other.event.type === 'alignment.changed' && other.event.seat === recipient))) return false;
    }
    return true;
  });
  if (!allReceipts.length) return;
  const start = eventOf(entries, 'action.started');
  const result = eventOf(entries, 'action.resolved');

  // If the primary actor has their own ability receipt while another player received a secondary side-notice
  // (e.g. Exorcist notifying Demon), handle cross-seat side notices in actionSummary rather than colliding here.
  const actorSeat = actionActor(entries, history);
  const ownReceipts = actorSeat !== undefined && allReceipts.some(item => item.event.recipientSeat === actorSeat)
    ? allReceipts.filter(item => item.event.recipientSeat === actorSeat)
    : allReceipts;

  if (ownReceipts.length > 1) {
    const owner = ownReceipts[0]!.event.recipientSeat;
    const sameOwner = ownReceipts.every(item => item.event.recipientSeat === owner);
    const notice = ownReceipts[0]!.event.actualMessage;
    if (reader.storyteller && !sameOwner && notice.type === 'roleInPlay'
      && ownReceipts.length === allReceipts.length
      && ownReceipts.every(({ event }) => event.actualMessage.type === 'roleInPlay' && event.actualMessage.role === notice.role)
      && !entries.some(({ event }) => event.type === 'choice.made' || event.type === 'choice.passed')) {
      const recipients = [...new Set(ownReceipts.map(item => item.event.recipientSeat))];
      return `${joinSubjects(recipients, reader)}得知，${journalRoleName(notice.role)}在场。`;
    }
    if (sameOwner) {
      const { who, roleOverride } = informationActor(ownReceipts[0]!, actorSeat === undefined || actorSeat === owner, start, result, history, reader);
      const choiceEvents = entries.flatMap(entry =>
        (entry.event.type === 'choice.made' || entry.event.type === 'choice.passed') && entry.event.chooserSeat === owner ? [entry.event] : []);
      const prefix = combinedChoicesClause(choiceEvents, reader, roleOverride) ?? who;
      const body = ownReceipts.map(item => informationText(item.event.actualMessage, owner, reader, item.event.displayRole)).join('；');
      return `${prefix}${choiceEvents.length ? '，得知' : '得知，'}${body}。`;
    }
    return entries.filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed' || entry.event.type === 'information.received')
      .map(entry => compactReceipt(entry, reader, actorSeat)).join('');
  }

  const receiptEntry = ownReceipts[0]!;
  const receipt = receiptEntry.event;
  const owner = receipt.recipientSeat;
  const sameOwner = actorSeat === undefined ? receiptEntry.actorSeat === undefined || receiptEntry.actorSeat === owner : actorSeat === owner;
  const message = receipt.actualMessage;
  if (message.type === 'nightwatchmanKnown' && seatShowsRole(reader, message.player.seat, 'nightwatchman')) {
    return `${seatName(message.player.seat, reader)}向${seatName(owner, reader)}表明了身份。`;
  }
  if (message.type === 'identity' || message.type === 'abilityGrant' || ['evilRecognition', 'teamRecognition'].includes(message.type) || message.type === 'demonBluffs'
    || message.type === 'roleInPlay' && receipt.displayRole?.toLowerCase() === 'alchemist') {
    return compactEntry(receiptEntry, reader);
  }

  const displayRole = receipt.displayRole;
  const { who, roleOverride } = informationActor(receiptEntry, sameOwner, start, result, history, reader);
  const matchingChoices = entries.flatMap(entry =>
    entry.event.type === 'choice.made' && entry.event.chooserSeat === owner && (!displayRole || entry.event.displayRole === displayRole)
      ? [entry.event] : []);
  const prefix = matchingChoices.length ? combinedChoicesClause(matchingChoices, reader, roleOverride)! : who;

  const visit = visitSummary(receipt, matchingChoices, prefix);
  if (visit) return visit;
  if (message.type === 'fishermanAdvice') return `${who}收到建议「${message.advice.replace(/。$/u, '')}」。`;
  if (message.type === 'artistAnswer') {
    return `${who}私下提问「${message.question}」，得知答案是「${artistAnswerLabel(message.answer)}」。`;
  }
  if (isAmnesiacInformation(message)) return amnesiacSummary(who, message, seat => seatName(seat, reader));
  if (message.type === 'balloonistPlayer') {
    return `${who}得知的玩家是${seatName(message.player.seat, reader)}。`;
  }
  if (message.type === 'madnessAlignment') {
    return `${who}须疯狂地证明${seatName(message.player.seat, reader)}属于${factionName(message.alignment)}阵营。`;
  }
  const actual = informationText(message, owner, reader, displayRole);
  if (reader.storyteller && message.type === 'langzhongWord') {
    const redirect = eventsOf(entries, 'rule.applied').find(rule => rule.redirect?.chooserSeat === owner)?.redirect;
    if (redirect) return `${who}得知，${seatName(redirect.seat, reader)}的${actual}。`;
  }
  const sameTargets = selectedMessageTargets(matchingChoices, message);
  const learned = message.type === 'sameAlignment' && sameTargets ? `他们${message.yes ? '属于同一阵营' : '属于不同阵营'}`
    : message.type === 'villageIdiotAlignment' && sameTargets ? `对方属于${factionName(message.alignment)}阵营`
    : message.type === 'dreamerRoles' && sameTargets ? `对方是${journalRoleName(message.goodRole)}或${journalRoleName(message.evilRole)}`
    : message.type === 'demonAmongTwo' && sameTargets ? `他们之中${message.yes ? '有' : '没有'}恶魔`
    : message.type === 'playerRole' && sameTargets ? `${message.player.seat === owner ? '自己' : '对方'}是${journalRoleName(message.role)}`
    : actual;
  let normal = `${prefix}${matchingChoices.length ? '，' : ''}得知，${learned}。`;
  if (message.type === 'playerRole' && journalRoleName(displayRole ?? '') === '祖母') {
    normal = `${who}得知，${reader.selfSeat === owner ? '你的' : ''}孙子是${seatName(message.player.seat, reader)}，角色是${journalRoleName(message.role)}。`;
  }
  return normal.replace('，得知，', '，得知');
}
