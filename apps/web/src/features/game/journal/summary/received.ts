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
    if (ownReceipts.length === 2 && evilRec && bluffsRec && evilRec.actualMessage.demon.seat === reader.selfSeat) {
      const team = informationText(evilRec.actualMessage, reader.selfSeat, reader);
      const bluffs = bluffsRec.actualMessage.bluffs;
      return `${team}，${bluffs.length ? '可伪装成' + bluffs.map(journalRoleName).join('、') : '未收到伪装角色'}。`;
    }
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

type ReceiptEntry = JournalEntry & { event: EventOf<'information.received'> };

export function receivedSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string | undefined {
  const receipts = entries.filter((entry): entry is ReceiptEntry => {
    const { event } = entry;
    if (event.type !== 'information.received') return false;
    if (reader.storyteller && event.actualMessage.type === 'alignment') {
      const { alignment } = event.actualMessage;
      if (entries.some(({ event: other }) => other.type === 'alignment.changed'
        && other.seat === event.recipientSeat && other.after === alignment)) return false;
    }
    if (reader.storyteller && event.channel === 'setup' && event.actualMessage.type === 'identity') {
      const recipient = event.recipientSeat;
      if (entries.some(other =>
        (other.event.type === 'identity.changed' && other.event.seat === recipient) ||
        (other.event.type === 'alignment.changed' && other.event.seat === recipient))) return false;
    }
    return true;
  });
  if (!receipts.length) return;
  const actorSeat = actionActor(entries, history);
  const hasOwnReceipt = actorSeat !== undefined && receipts.some(entry => entry.event.recipientSeat === actorSeat);
  const primary = hasOwnReceipt ? receipts.filter(entry => entry.event.recipientSeat === actorSeat) : receipts;
  const sideNotices = hasOwnReceipt ? receipts.filter(entry => entry.event.recipientSeat !== actorSeat)
    .map(entry => compactReceipt(entry, reader, actorSeat)).join('') : '';
  const resultEntry = entries.find(entry => entry.event.type === 'action.resolved');
  const result = resultEntry?.event;
  const outcome = !hasOwnReceipt && result?.type === 'action.resolved' && !['effective', 'passed'].includes(result.outcome)
    ? compactEntry(resultEntry!, reader) : '';
  const text = primaryReceivedSummary(entries, history, reader, primary, actorSeat);
  return `${text}${sideNotices}${outcome}`;
}

// A special interaction may wake a living Ravenkeeper. Only describe a death
// that was already visible to this reader before the information arrived.
function diedBeforeReceipt(history: readonly JournalEntry[], receipt: ReceiptEntry) {
  const last = history.findLast(({ seq, event, phase, day }) => seq < receipt.seq && phase === receipt.phase && day === receipt.day
    && 'seat' in event && event.seat === receipt.event.recipientSeat
    && (event.type === 'life.changed' || event.type === 'life.announced' || event.type === 'death.resolved' && event.outcome === 'killed'));
  return last && (last.event.type === 'death.resolved' || 'alive' in last.event && !last.event.alive);
}

function primaryReceivedSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader,
  ownReceipts: ReceiptEntry[], actorSeat: number | undefined): string {
  const start = eventOf(entries, 'action.started');
  const result = eventOf(entries, 'action.resolved');

  if (ownReceipts.length > 1) {
    const owner = ownReceipts[0]!.event.recipientSeat;
    const sameOwner = ownReceipts.every(item => item.event.recipientSeat === owner);
    const notice = ownReceipts[0]!.event.actualMessage;
    if (reader.storyteller && !sameOwner && notice.type === 'roleInPlay' && !notice.selected
      && ownReceipts.every(({ event }) => event.actualMessage.type === 'roleInPlay' && !event.actualMessage.selected && event.actualMessage.role === notice.role)
      && !entries.some(({ event }) => event.type === 'choice.made' || event.type === 'choice.passed')) {
      const recipients = [...new Set(ownReceipts.map(item => item.event.recipientSeat))];
      return `${joinSubjects(recipients, reader)}得知，${journalRoleName(notice.role)}在场。`;
    }
    if (sameOwner && ownReceipts.every(item => item.event.displayRole === ownReceipts[0]!.event.displayRole)) {
      const { who, roleOverride } = informationActor(ownReceipts[0]!, actorSeat === undefined || actorSeat === owner, start, result, history, reader);
      const choiceEvents = entries.flatMap(entry =>
        (entry.event.type === 'choice.made' || entry.event.type === 'choice.passed') && entry.event.chooserSeat === owner
        && (!ownReceipts[0]!.event.displayRole || entry.event.displayRole === ownReceipts[0]!.event.displayRole) ? [entry.event] : []);
      const prefix = combinedChoicesClause(choiceEvents, reader, roleOverride) ?? who;
      const body = ownReceipts.map(item => informationText(item.event.actualMessage, owner, reader, item.event.displayRole)).join('；');
      return `${prefix}${choiceEvents.length ? '，得知' : '得知，'}${body}。`;
    }
    return entries.filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed' || ownReceipts.some(item => item === entry))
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
    return compactReceipt(receiptEntry, reader, actorSeat);
  }

  const displayRole = receipt.displayRole;
  const { who, roleOverride } = informationActor(receiptEntry, sameOwner, start, result, history, reader);
  const matchingChoices = entries.flatMap(entry =>
    entry.event.type === 'choice.made' && entry.event.chooserSeat === owner && (!displayRole || entry.event.displayRole === displayRole)
      ? [entry.event] : []);
  if (entries.some(({ event }) => event.type === 'choice.made' && event.chooserSeat === owner && displayRole && event.displayRole !== displayRole)) {
    const choices = eventsOf(entries, 'choice.made').filter(item => item.chooserSeat === owner);
    return `${combinedChoicesClause(choices, reader)}。${compactReceipt(receiptEntry, reader, actorSeat)}`;
  }
  const prefix = matchingChoices.length ? combinedChoicesClause(matchingChoices, reader, roleOverride)! : who;

  const visit = visitSummary(receipt, matchingChoices, prefix);
  if (visit) return visit;
  if (message.type === 'nightWake') return `${who}看到${seatName(message.seat, reader)}醒来。`;
  if (message.type === 'preacherChosen') return `${who}被传教士选中，失去了能力。`;
  if (message.type === 'fishermanAdvice') return `${who}收到建议「${message.advice.replace(/。$/u, '')}」。`;
  if (message.type === 'artistAnswer') {
    return `${who}提问「${message.question}」，得到答复「${artistAnswerLabel(message.answer)}」。`;
  }
  if (isAmnesiacInformation(message)) return amnesiacSummary(who, message, seat => seatName(seat, reader));
  if (message.type === 'balloonistPlayer' || message.type === 'bingbiPlayer') {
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
  if (message.type === 'playerRole' && journalRoleName(displayRole ?? '') === '祖母') {
    return `${who}得知，${reader.selfSeat === owner ? '你的' : ''}孙子是${seatName(message.player.seat, reader)}，角色是${journalRoleName(message.role)}。`;
  }
  // A receipt can describe a different pair (redirection, fabricated information).
  // Only use pronouns when the delivered subjects match the original selection.
  const choice = matchingChoices.length === 1 && matchingChoices[0];
  if (choice && sameOwner && !choice.choiceContext && !choice.choiceOperation && !choice.grantedByOther && 'seats' in choice.selection) {
    const seats = choice.selection.seats;
    const targets = joinList(seats.map(seat => seat === owner ? '自己' : seatName(seat, reader)));
    const role = journalRoleName(choice.displayRole);
    const other = seats[0] === owner ? '自己' : '对方';
    const sameTargets = selectedMessageTargets([choice], message);
    let learned: string | undefined;
    if (message.type === 'wokeCount' && role === '侍女' && seats.length === 2) {
      learned = ['两人均未因自身能力醒来', '其中一人因自身能力醒来', '两人都因自身能力醒来'][message.count];
    } else if (message.type === 'yinlurenHit' && role === '引路人' && seats.length) {
      learned = `其中${message.yes ? '有人' : '无人'}被邪恶玩家选中或受到其能力影响`;
    } else if (message.type === 'langzhongWord' && seats.length === 1) {
      return `${who}查验了${targets}，得知${other}的${actual}。`;
    } else if (sameTargets) {
      switch (message.type) {
        case 'sameAlignment': learned = `两人阵营${message.yes ? '相同' : '不同'}`; break;
        case 'villageIdiotAlignment': learned = `${other}属于${factionName(message.alignment)}阵营`; break;
        case 'dreamerRoles': learned = `${other}是${journalRoleName(message.goodRole)}或${journalRoleName(message.evilRole)}`; break;
        case 'demonAmongTwo': learned = `其中${message.yes ? '有' : '没有'}恶魔`; break;
        case 'playerRole': learned = `${other}是${journalRoleName(message.role)}`; break;
      }
    }
    if (learned) {
      const verb = role === '守鸦人' && diedBeforeReceipt(history, receiptEntry) ? '死后查验了'
        : choice.displayRole === 'harlot' ? '拜访了' : '查验了';
      return `${who}${verb}${targets}，得知${learned}。`;
    }
  }
  return `${prefix}${matchingChoices.length ? '，得知' : '得知，'}${actual}。`;
}
