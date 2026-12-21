import type { JournalCategory, JournalEntry, JournalEvent } from '@ticktale/core';
import { verdictReasonText } from '@ticktale/characters/journal-text';
import { journalRoleName } from './journalRendering';
import { journalReaders, rolesAt, teamRecognitionText } from './journalOpening';
import {
  abilityNames, abilityLabel, artistAnswerLabel, assignmentChoices, changedStatus, combinedChoicesClause, compactEntry,
  factionName, informationText, groupAnswer, joinList, joinNames, joinSubjects, registrationClause,
  seatName, seatShowsRole, selfProtection, sentence, subject, voteSettledText, type JournalReader,
} from './summaryText';
import { GAME_COPY } from '../text/gameCopy';

export interface JournalSummary {
  id: string;
  entries: JournalEntry[];
  text: string;
  categories: JournalCategory[];
}

type EventOf<T extends JournalEvent['type']> = Extract<JournalEvent, { type: T }>;

function selectedMessageTargets(
  choices: readonly EventOf<'choice.made'>[],
  message: EventOf<'information.received'>['actualMessage'],
): boolean {
  const chosenSeats = choices.flatMap(choice => 'seats' in choice.selection ? choice.selection.seats : []);
  if (!chosenSeats.length) return false;
  const targets = 'players' in message ? message.players.map(player => player.seat) : 'player' in message ? [message.player.seat] : [];
  return targets.length > 0 && [...targets].sort((a, b) => a - b).join(',') === [...chosenSeats].sort((a, b) => a - b).join(',');
}

function eventOf<T extends JournalEvent['type']>(entries: readonly JournalEntry[], type: T): EventOf<T> | undefined {
  return entries.find(entry => entry.event.type === type)?.event as EventOf<T> | undefined;
}

function eventsOf<T extends JournalEvent['type']>(entries: readonly JournalEntry[], type: T): EventOf<T>[] {
  return entries.flatMap(entry => entry.event.type === type ? [entry.event as EventOf<T>] : []);
}

function actionActor(entries: readonly JournalEntry[], history: readonly JournalEntry[] = entries): number | undefined {
  const actionId = entries.find(entry => entry.actionId)?.actionId;
  const context = actionId ? history.filter(entry => entry.actionId === actionId) : entries;
  return context.find(entry => entry.event.type === 'action.started')?.actorSeat
    ?? context.find(entry => entry.actorSeat !== undefined && ['choice.made', 'choice.passed', 'ruling.made', 'action.resolved'].includes(entry.event.type))?.actorSeat
    ?? entries.find(entry => entry.actorSeat !== undefined)?.actorSeat;
}

function compactReceipt(entry: JournalEntry, reader: JournalReader, actorSeat: number | undefined): string {
  return compactEntry(entry.event.type === 'information.received' && actorSeat !== undefined && entry.event.recipientSeat !== actorSeat
    ? { ...entry, event: { ...entry.event, displayRole: undefined } } : entry, reader);
}

function isSystemEntry(entry: JournalEntry): boolean {
  return entry.event.type === 'action.started' && entry.event.system === true
    || 'role' in entry.event && entry.event.role === 'system-evil-information';
}

function historicalMalady(entries: readonly JournalEntry[], seat: number | undefined, seq: number): string | undefined {
  if (seat === undefined) return;
  const changes = entries.filter((entry): entry is JournalEntry & { event: EventOf<'status.changed'> } =>
    entry.event.type === 'status.changed' && entry.event.seat === seat).sort((a, b) => a.seq - b.seq);
  const previous = changes.findLast(entry => entry.seq <= seq);
  const status = previous?.event.after ?? changes[0]?.event.before;
  if (!status) return;
  if (status.drunk && status.poisoned) return '既醉酒又中毒';
  if (status.drunk) return '醉酒';
  if (status.poisoned) return '中毒';
}

function actorSubjectWithSource(
  seat: number | undefined,
  displayRole: string | undefined,
  start: EventOf<'action.started'> | undefined,
  reader: JournalReader,
  sameOwner = true,
): { who: string; roleOverride?: string; simulated: boolean } {
  if (!sameOwner) return { who: subject(seat, undefined, reader), simulated: false };
  const simulated = start?.mode === 'simulated' && sameOwner;
  if (simulated && seat !== reader.selfSeat) {
    const roleOverride = `${subject(seat, start.sourceRole, reader)}以${journalRoleName(start.role)}身份`;
    return { who: roleOverride, roleOverride, simulated: true };
  }
  if (!simulated && sameOwner && start?.sourceRole && start.sourceRole !== start.role && seat !== reader.selfSeat) {
    const roleOverride = `${subject(seat, start.sourceRole, reader)}使用${journalRoleName(start.role)}能力`;
    return { who: roleOverride, roleOverride, simulated: false };
  }
  return { who: subject(seat, displayRole ?? start?.role, reader), simulated };
}

/** The public sentence describes what was delivered. The reference stays in the underlying ruling. */
function informationActor(entry: JournalEntry & { event: EventOf<'information.received'> }, sameOwner: boolean,
  start: EventOf<'action.started'> | undefined, result: EventOf<'action.resolved'> | undefined,
  history: readonly JournalEntry[], reader: JournalReader) {
  const { recipientSeat, displayRole } = entry.event;
  const actor = actorSubjectWithSource(recipientSeat, displayRole, start, reader, sameOwner);
  if (!sameOwner || !reader.storyteller || reader.selfSeat === recipientSeat || entry.event.channel !== 'ability') return actor;
  const state = historicalMalady(history, recipientSeat, entry.seq)
    ?? (result?.outcome === 'ineffective' && result.reason !== 'vortox' && !actor.simulated ? '本次能力失效' : undefined);
  if (!state) return actor;
  const who = actor.who + state + '，';
  return { ...actor, who, roleOverride: who };
}

function recognitionSummary(entries: JournalEntry[], reader: JournalReader, history: readonly JournalEntry[], start = eventOf(entries, 'action.started')): string {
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

function receivedSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string | undefined {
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

  if (message.type === 'fishermanAdvice') return `${who}收到建议「${message.advice.replace(/。$/u, '')}」。`;
  if (message.type === 'artistAnswer') {
    return `${who}私下提问「${message.question}」，得知答案是「${artistAnswerLabel(message.answer)}」。`;
  }
  if (message.type === 'balloonistPlayer') {
    return `${who}得知的玩家是${seatName(message.player.seat, reader)}。`;
  }
  if (message.type === 'madnessAlignment') {
    return `${who}须疯狂地证明${seatName(message.player.seat, reader)}属于${factionName(message.alignment)}阵营。`;
  }
  const actual = informationText(message, owner, reader);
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

function impairmentCauseText(
  start: EventOf<'action.started'> | undefined,
  result: EventOf<'action.resolved'> | undefined,
  malady: string | undefined,
): string {
  if (start?.mode === 'simulated' || result?.reason === 'simulated') return '因属于模拟行动';
  if (malady) return `因当时${malady}`;
  if (result?.reason === 'impaired') return '因醉酒或中毒';
  return '因能力失效';
}

function protectionNames(death: EventOf<'death.resolved'>, reader: JournalReader) {
  if (death.tags.includes('demon-ability') && death.preventedBy?.length === 1
    && ['summoner', 'pithag'].includes(death.preventedBy[0]!.role)) return '说书人按造魔规则';
  return death.preventedBy?.map(p => {
    if (p.seat === null) return '说书人的' + journalRoleName(p.role);
    if (p.role === 'princess' && seatShowsRole(reader, p.seat, 'cannibal'))
      return seatName(p.seat, reader) + '继承的公主能力';
    return subject(p.seat, p.role, reader);
  }).join('、');
}

function deathOutcomeClause(
  death: EventOf<'death.resolved'>,
  actorSeat: number | undefined,
  reader: JournalReader,
  inlineAfterChoice: boolean,
): string {
  const person = seatName(death.seat, reader);
  const protections = protectionNames(death, reader);
  const bypassed = death.bypassedPreventions?.map(p => (p.seat === null ? '说书人的' + journalRoleName(p.role) : subject(p.seat, p.role, reader))).join('、');
  if (death.outcome === 'prevented') {
    if (death.preventedBy?.length === 1 && death.preventedBy[0]!.seat === death.seat) {
      return selfProtection(death.seat, death.preventedBy[0]!.role, reader);
    }
    return `${person}的死亡被${protections || '保护'}阻止`;
  }
  if (death.outcome === 'noChange') {
    return inlineAfterChoice ? `${person}未因此死亡` : `针对${person}的行动未造成新的死亡`;
  }
  if (death.hostSeat !== undefined) return `${person}因宿主${seatName(death.hostSeat, reader)}死亡而一同死亡`;
  if (inlineAfterChoice && death.sourceSeat === actorSeat) {
    return `${person}死亡${bypassed ? `（穿透了${bypassed}的保护）` : ''}`;
  }
  if (death.sourceSeat === null && death.tags.includes('pierce') && !death.tags.includes('execution')) {
    return `${person}被说书人裁定死亡${bypassed ? `，穿透了${bypassed}的保护` : ''}`;
  }
  if (death.sourceSeat === death.seat) {
    return `${person}因自身能力死亡${bypassed ? `，穿透了${bypassed}的保护` : ''}`;
  }
  return `${person}${death.sourceSeat === null ? '' : `因${seatName(death.sourceSeat, reader)}的行动`}死亡${bypassed ? `，穿透了${bypassed}的保护` : ''}`;
}

function summarizeEffectsAndStatuses(
  entries: readonly JournalEntry[],
  reader: JournalReader,
): string[] {
  const effects = eventsOf(entries, 'effect.changed');
  const statuses = eventsOf(entries, 'status.changed');
  const out: string[] = [];
  const handledStatusSeats = new Set<number>();

  // Group multi-target effects sharing the same source, role, kind, and state (e.g. Minstrel mass drunkenness).
  const groups = new Map<string, EventOf<'effect.changed'>[]>();
  for (const effect of effects) {
    const key = `${effect.sourceSeat}:${effect.role}:${effect.kind}:${effect.prevented ? 'prevented' : effect.state}`;
    const list = groups.get(key) ?? [];
    list.push(effect);
    groups.set(key, list);
  }

  for (const group of groups.values()) {
    const first = group[0]!;
    const source = entries.find(entry => entry.event.type === 'action.started'
      && entry.actorSeat === first.sourceSeat && entry.event.role === first.role)?.event;
    const sourceWho = first.sourceSeat === null ? '说书人'
      : reader.storyteller && source?.type === 'action.started' && source.sourceRole !== first.role
        ? actorSubjectWithSource(first.sourceSeat, first.role, source, reader).who
        : subject(first.sourceSeat, first.role, reader);
    const kindLabel = first.kind === 'drunk' ? '醉酒效果' : '毒';
    if (first.prevented) {
      out.push(`${joinNames(group.map(effect => effect.targetSeat), reader)}免于${first.kind === 'drunk' ? '醉酒' : '中毒'}。`);
      continue;
    }
    if (group.length === 1) {
      const target = first.targetSeat;
      const matchingStatus = statuses.find(s => s.seat === target);
      if (first.state === 'active' && matchingStatus) {
        const onlySameMaladyActivated =
          (first.kind === 'drunk' && !matchingStatus.before.drunk && matchingStatus.after.drunk && matchingStatus.before.poisoned === matchingStatus.after.poisoned && matchingStatus.before.alive === matchingStatus.after.alive) ||
          (first.kind === 'poisoned' && !matchingStatus.before.poisoned && matchingStatus.after.poisoned && matchingStatus.before.drunk === matchingStatus.after.drunk && matchingStatus.before.alive === matchingStatus.after.alive);
        if (onlySameMaladyActivated) handledStatusSeats.add(target);
      }
      if (first.state === 'ended' && matchingStatus) {
        const onlySameMaladyCleared =
          (first.kind === 'drunk' && matchingStatus.before.drunk && !matchingStatus.after.drunk && matchingStatus.before.poisoned === matchingStatus.after.poisoned && matchingStatus.before.alive === matchingStatus.after.alive) ||
          (first.kind === 'poisoned' && matchingStatus.before.poisoned && !matchingStatus.after.poisoned && matchingStatus.before.drunk === matchingStatus.after.drunk && matchingStatus.before.alive === matchingStatus.after.alive);
        if (onlySameMaladyCleared) {
          handledStatusSeats.add(target);
          const recovery = first.kind === 'drunk' ? '已醒酒' : '已解毒';
          out.push(first.sourceSeat === target ? `${sourceWho}${recovery}。`
            : `${sourceWho}对${seatName(target, reader)}的${kindLabel}已结束，${seatName(target, reader)}${recovery}。`);
          continue;
        }
      }
      if (first.key === 'village-idiot-extra' && first.state === 'active') {
        const grant = source?.type === 'action.started' && source.sourceRole !== first.role ? `${sourceWho}时，` : '';
        out.push(`${grant}说书人指定${seatName(target, reader)}持续醉酒。`);
      } else if (first.sourceSeat === target && first.state === 'active') {
        out.push(`${sourceWho}${first.kind === 'drunk' ? '醉酒' : '中毒'}了。`);
      } else out.push(`${sourceWho}对${seatName(target, reader)}的${kindLabel}${{ active: '已施加', suspended: '暂时失效', ended: '已结束' }[first.state]}。`);
    } else {
      const targets = group.map(item => item.targetSeat);
      for (const seat of targets) {
        const matchingStatus = statuses.find(s => s.seat === seat);
        if (!matchingStatus) continue;
        const simpleChange = matchingStatus.before.alive === matchingStatus.after.alive
          && (first.kind === 'drunk' ? matchingStatus.before.poisoned === matchingStatus.after.poisoned : matchingStatus.before.drunk === matchingStatus.after.drunk);
        if (simpleChange) handledStatusSeats.add(seat);
      }
      if (first.key === 'interaction.alchemist-organ-grinder' && first.state === 'active') {
        out.push(`炼金术士与街头风琴手的相克使${joinNames(targets, reader)}同时醉酒。`);
      } else if (first.state === 'active') {
        out.push(`${sourceWho}使${joinNames(targets, reader)}${first.kind === 'drunk' ? '醉酒' : '中毒'}。`);
      } else if (first.state === 'ended') {
        const recovered = targets.filter(seat => statuses.some(s => s.seat === seat && (first.kind === 'drunk' ? s.before.drunk && !s.after.drunk : s.before.poisoned && !s.after.poisoned)));
        const recoveryTail = recovered.length === targets.length
          ? `，${recovered.length > 2 ? '上述玩家' : joinNames(recovered, reader)}${first.kind === 'drunk' ? '已醒酒' : '已解毒'}`
          : recovered.length > 0
            ? `，其中${joinNames(recovered, reader)}${first.kind === 'drunk' ? '已醒酒' : '已解毒'}`
            : '';
        out.push(`${sourceWho}对${joinNames(targets, reader)}的${kindLabel}已结束${recoveryTail}。`);
      } else {
        out.push(`${sourceWho}对${joinNames(targets, reader)}的${kindLabel}暂时失效。`);
      }
    }
  }

  for (const statusEntry of entries) {
    if (statusEntry.event.type !== 'status.changed') continue;
    if (handledStatusSeats.has(statusEntry.event.seat)) continue;
    out.push(sentence(changedStatus(statusEntry.event, reader)));
  }
  return out;
}

function summarizePrivateStates(entries: readonly JournalEntry[], reader: JournalReader): string[] {
  const states = eventsOf(entries, 'privateState.changed');
  if (!states.length) return [];
  const [ended, active] = states;
  if (states.length === 2 && ended?.key === 'master' && ended.state === 'ended'
    && active?.key === 'master' && active.state === 'active' && ended.ownerSeat === active.ownerSeat && ended.role === active.role) {
    const verb = ended.targetSeat === active.targetSeat ? '继续选择' : '改选';
    return [`${subject(active.ownerSeat, active.role, reader)}${verb}${seatName(active.targetSeat, reader)}为主人。`];
  }
  const groups = new Map<string, EventOf<'privateState.changed'>[]>();
  for (const item of states) {
    const key = `${item.ownerSeat}:${item.role}:${item.key}:${item.state}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const out: string[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    const targets = joinNames(group.map(item => item.targetSeat), reader);
    if (first.key === 'protection') {
      const label = first.role === 'devilsadvocate' ? '处决保护' : '保护';
      out.push(first.state === 'active'
        ? `${subject(first.ownerSeat, first.role, reader)}为${targets}施加了${label}。`
        : `${subject(first.ownerSeat, first.role, reader)}对${targets}的${label}已结束。`);
    } else {
      out.push(`${targets}${first.state === 'active' ? '成为' : '不再是'}${subject(first.ownerSeat, first.role, reader)}的主人。`);
    }
  }
  return out;
}

function summarizeIdentityAndAlignment(entries: readonly JournalEntry[], reader: JournalReader): string[] {
  const identities = eventsOf(entries, 'identity.changed');
  const alignments = eventsOf(entries, 'alignment.changed');
  const identityReceipts = eventsOf(entries, 'information.received').flatMap(item =>
    item.channel === 'setup' && item.actualMessage.type === 'identity' ? [item] : []);
  const seats = [...new Set([...identities.map(i => i.seat), ...alignments.map(a => a.seat)])];
  const out: string[] = [];
  for (const seat of seats) {
    const idChange = identities.findLast(item => item.seat === seat);
    const alignChange = alignments.findLast(item => item.seat === seat);
    const receipt = identityReceipts.findLast(item => item.recipientSeat === seat);
    const disguise = receipt && receipt.actualMessage.type === 'identity' && idChange && receipt.actualMessage.role !== idChange.after
      ? journalRoleName(receipt.actualMessage.role) : undefined;
    const informedNote = receipt
      ? (disguise ? `，认知身份为${disguise}` : '，已获知新身份')
      : '';
    if (idChange && alignChange) {
      out.push(`${seatName(seat, reader)}由${journalRoleName(idChange.before)}变为${journalRoleName(idChange.after)}（阵营转为${factionName(alignChange.after)}${informedNote}）。`);
    } else if (idChange) {
      out.push(`${seatName(seat, reader)}由${journalRoleName(idChange.before)}变为${journalRoleName(idChange.after)}${informedNote ? `（${informedNote.slice(1)}）` : ''}。`);
    } else if (alignChange) {
      out.push(`${seatName(seat, reader)}由${factionName(alignChange.before)}转为${factionName(alignChange.after)}${informedNote}。`);
    }
  }
  return out;
}

function actionSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string {
  const actionId = entries.find(entry => entry.actionId)?.actionId;
  const historicalStart = actionId ? history.find(entry => entry.actionId === actionId && entry.event.type === 'action.started')?.event : undefined;
  const ownStart = eventOf(entries, 'action.started');
  const start = ownStart ?? (historicalStart?.type === 'action.started' ? historicalStart : undefined);
  if (reader.storyteller && reader.eventRoles && start?.abilityKey === 'summon') {
    // A Legion summon can replace the actor too. Describe the choice with the roles at its start.
    const eventRoles = new Map(reader.eventRoles);
    for (const change of eventsOf(entries, 'identity.changed').reverse()) eventRoles.set(change.seat, change.before);
    reader = { ...reader, eventRoles };
  }
  const result = eventOf(entries, 'action.resolved');
  const system = start?.system || entries.some(isSystemEntry);
  if (reader.storyteller && start?.abilityKey === 'liveOrDie' && start.role === 'alhadikhia'
    && result?.outcome === 'effective') {
    const attempts = eventsOf(entries, 'death.resolved');
    const batch = attempts.slice(-3);
    const shield = batch[0]?.preventedBy?.find(source => source.role === 'princess');
    if (shield && new Set(batch.map(death => death.seat)).size === 3
      && batch.every(death => death.outcome === 'prevented' && death.preventedBy?.some(source =>
        source.role === 'princess' && source.seat === shield.seat))) {
      const prior = attempts.slice(0, -3).map(death => sentence(deathOutcomeClause(death, actionActor(entries, history), reader, false))).join('');
      return `${prior}三人均存活，哈迪寂亚触发集体死亡。${protectionNames(batch[0]!, reader)}保护了${joinNames(batch.map(death => death.seat), reader)}。`;
    }
  }
  const administrative = entries.every(entry => ['action.started', 'action.resolved', 'ruling.made'].includes(entry.event.type));
  // The access log records authorization, actual opening and expiry independently.
  // An impaired ability changes what is shown, not whether the viewer opened it.
  if (administrative && (start?.abilityKey ?? result?.abilityKey) === 'grimoire'
    && history.some(item => item.event.type === 'grimoire.display' && item.event.recipientSeat === actionActor(entries, history)
      && item.day === entries[0]!.day && item.phase === entries[0]!.phase)) return '';
  if (administrative && result?.outcome === 'scheduled' && actionId && !ownStart
    && history.some(item => item.actionId === actionId && item.event.type === 'choice.passed')) return '';
  if (administrative && actionId && (!result || result.outcome === 'effective')) {
    const receipts = history.filter((entry): entry is JournalEntry & { event: EventOf<'information.received'> } =>
      entry.actionId === actionId && entry.day === entries[0]!.day && entry.phase === entries[0]!.phase && entry.event.type === 'information.received');
    const covered = entries.every(entry => {
      const event = entry.event;
      if (event.type !== 'ruling.made') return true;
      if (['statement', 'madness'].includes(event.abilityKey)) return false;
      return receipts.some(receipt => {
        if (receipt.seq <= entry.seq) return false;
        const message = receipt.event.actualMessage;
        if (event.answer === true) return true;
        if (typeof event.answer === 'string' && (message.type === 'roleInPlay' || message.type === 'abilityGrant'))
          return journalRoleName(event.answer) === journalRoleName(message.role);
        if (Array.isArray(event.answer) && message.type === 'demonBluffs')
          return event.answer.length === message.bluffs.length && event.answer.every(role => typeof role === 'string' && message.bluffs.includes(role));
        return event.answer !== undefined && JSON.stringify(event.answer) === JSON.stringify(message);
      });
    });
    if (receipts.length && covered) return '';
  }
  if (system && administrative) {
    if (result?.outcome === 'effective') return '';
    const key = start?.abilityKey ?? result?.abilityKey ?? '';
    const label = abilityNames[key.split(':')[0]!] ?? (key === 'bluffs' ? '恶魔伪装' : '系统行动');
    return result ? `${label}${{ ineffective: '未生效', noChange: '未产生变化', passed: '已跳过', scheduled: '将在后续结算' }[result.outcome]}。`
      : `开始处理${label}。`;
  }
  if (start?.abilityKey === 'recognition' || start?.abilityKey.startsWith('recognition:') || entries.some(entry => entry.event.type === 'information.received' && ['evilRecognition','teamRecognition','demonBluffs'].includes(entry.event.actualMessage.type))) {
    return recognitionSummary(entries, reader, history, ownStart ?? (start?.system ? start : undefined));
  }

  const actorSeat = actionActor(entries, history);
  if (reader.storyteller) {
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
    if (start?.abilityKey === 'kill' && start.role === 'lil-monsta'
      && eventsOf(entries, 'ruling.made').some(item => item.rule === 'choosePlayer' && Array.isArray(item.answer) && !item.answer.length))
      return '说书人本夜未指定小怪宝杀人。';
    const hunter = eventsOf(entries, 'ruling.made').find(item => item.role === 'bountyhunter' && item.rule === 'choosePlayer'
      && (item.abilityKey === 'alignment' || item.abilityKey === 'decision'));
    if (hunter && Array.isArray(hunter.answer)) {
      const cause = hunter.abilityKey === 'alignment' ? '哲学家获得赏金猎人能力' : '卡扎力分配后赏金猎人仍在场';
      if (!hunter.answer.length) return `${cause}，说书人未选择镇民变为邪恶。`;
      const [target] = hunter.answer;
      const change = eventsOf(entries, 'alignment.changed').find(item => item.seat === target && item.after === 'evil');
      if (change) return `${cause}，说书人指定${summarizeIdentityAndAlignment(entries, reader).join('')}`;
    }
    const assignments = eventsOf(entries, 'identity.changed');
    if (start?.abilityKey === 'deferredMarionette') {
      const change = assignments.find(item => item.after === 'marionette');
      if (change) {
        const parts = [seatName(change.seat, reader) + '由' + journalRoleName(change.before) + '变为邪恶的提线木偶'];
        for (const { recipientSeat, actualMessage } of eventsOf(entries, 'information.received')) {
          if (recipientSeat === change.seat && actualMessage.type === 'identity')
            parts.push('认知身份仍为' + journalRoleName(actualMessage.role));
          if (actualMessage.type === 'playerRole' && actualMessage.role === 'marionette')
            parts.push(seatName(recipientSeat, reader) + '得知' + change.seat + '号是提线木偶');
        }
        return parts.join('，') + '。';
      }
    }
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
            parts.push(seatName(recipientSeat, reader) + '得知' + actualMessage.player.seat + '号是提线木偶');
          }
        }
        return parts.join('，') + '。';
      }
    }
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
        return `${subject(actorSeat, mutation, prior)}更换角色，${details.join('，')}。${takeover ? '说书人接手召唤师能力。' : ''}`;
      }
      if (!assignments.length && deliveries.length) {
        const details = deliveries.map(({ seat, role }) => reader.eventRoles?.get(seat) === role
          ? seatName(seat, reader) : `${seatName(seat, reader)}（获知身份为${journalRoleName(role)}）`);
        return `${subject(actorSeat, mutation, reader)}为${details.join('、')}更换了角色。`;
      }
    }
    if (start?.abilityKey === 'assignMinions' && assignments.length && result?.outcome === 'effective') {
      const details = assignments.map(change => {
        const prior = seatShowsRole(reader, change.seat, change.before) ? '' : `由${journalRoleName(change.before)}`;
        return `${seatName(change.seat, reader)}${prior}变为${journalRoleName(change.after)}`;
      });
      return `${subject(actorSeat, start.role, reader)}指定爪牙，${details.join('，')}。`;
    }
    const grants = eventsOf(entries, 'information.received').flatMap(item => item.actualMessage.type === 'abilityGrant'
      ? [{ ...item.actualMessage, seat: item.recipientSeat }] : []);
    const giver = grants.find(item => item.direction === 'given');
    const receiver = grants.find(item => item.direction === 'received');
    if (giver && receiver && grants.length === 2 && giver.role === receiver.role)
      return `${subject(giver.seat, start?.role, reader)}将${journalRoleName(giver.role)}的能力授予${seatName(receiver.seat, reader)}。`;
  }
  const { who: actorWho, roleOverride } = actorSubjectWithSource(actorSeat, start?.role, start, reader);
  const resultEntry = entries.find(entry => entry.event === result);
  const malady = historicalMalady(history, actorSeat, (resultEntry ?? entries.at(-1))!.seq);
  const cause = impairmentCauseText(start, result, malady);

  // A mandatory pass records a timing constraint, not a choice to decline.
  if (start?.abilityKey === 'pass' && result?.outcome === 'passed'
    && eventOf(entries, 'attack.declared')?.kind === 'pass' && !eventOf(entries, 'choice.passed')) return '';

  // Special self-contained mechanical actions (Storyteller / Revealed view):
  if (start?.abilityKey === 'surviveFirstDeath' && result?.outcome === 'effective' && reader.selfSeat === undefined) {
    return `${actorWho}触发首次免死，暗中保持存活并在场面上表现为死亡。`;
  }
  if (start?.abilityKey === 'statement' && reader.selfSeat === undefined) {
    const ruling = eventOf(entries, 'ruling.made');
    if (ruling && typeof ruling.answer === 'boolean') {
      const claim = eventOf(entries, 'public.claim');
      if (claim?.claim.type === 'statement') return `${actorWho}声明「${claim.claim.text}」，说书人裁定为${ruling.answer ? '真' : '假'}。`;
      return `说书人裁定${actorWho}今日的公开声明为「${ruling.answer ? '真' : '假'}」。`;
    }
    if (administrative && !ruling && (!result || result.outcome === 'effective')) return '';
  }
  if (start?.abilityKey === 'death' && start.role === 'gossip' && result && reader.selfSeat === undefined) {
    const deaths = eventsOf(entries, 'death.resolved');
    if (deaths.length) {
      const clauses = deaths.map(death => deathOutcomeClause(death, actorSeat, reader, true));
      return `${actorWho}因今日公开声明属实，造成${clauses.join('；')}。`.replace('造成', deaths[0]!.outcome === 'killed' ? '使' : '触发死亡结算，');
    }
    return malady
      ? `${actorWho}结算今日公开声明，因当时${malady}未造成死亡。`
      : `${actorWho}今日公开声明不成立，本夜未造成死亡。`;
  }
  if (start?.abilityKey === 'death' && start.role === 'tinker' && result && reader.selfSeat === undefined) {
    const death = eventOf(entries, 'death.resolved');
    if (death?.outcome === 'killed') return `说书人裁定${actorWho}因自身能力死亡。`;
    if (death?.outcome === 'prevented') return `说书人裁定${actorWho}触发死亡，${deathOutcomeClause(death, actorSeat, reader, false)}。`;
    return `说书人本夜未让${actorWho}死亡。`;
  }
  if (start?.abilityKey === 'nomination' && start.role === 'virgin' && reader.selfSeat === undefined) {
    const nominator = result?.targetSeat !== undefined ? seatName(result.targetSeat, reader) : '提名者';
    if (entries.some(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'immediateExecution')) {
      return `${nominator}首次提名${actorWho}，被视为镇民并立即被处决。`;
    }
    if (result?.outcome === 'ineffective') {
      return `${nominator}首次提名${actorWho}，${cause}，能力已消耗且未触发处决。`;
    }
    if (result?.reason === 'notTownsfolk') {
      return `${nominator}首次提名${actorWho}，因${nominator}未被视为镇民，能力已消耗且提名照常进行。`;
    }
  }

  const choiceEvents = entries.flatMap(entry =>
    entry.event.type === 'choice.made' || entry.event.type === 'choice.passed' ? [entry.event] : []);
  if (reader.storyteller && start?.role === 'ogre' && start.abilityKey === 'friend') {
    const selected = eventOf(entries, 'choice.made')?.selection;
    const friend = selected && 'seats' in selected ? selected.seats[0] : undefined;
    const rule = eventsOf(entries, 'interaction.applied').find(item => item.stage === 'alignmentDecision'
      && (item.ruleId === 'ogre-spy' || item.ruleId === 'ogre-recluse'));
    if (friend !== undefined && rule) {
      const reason = rule.ruleId === 'ogre-spy' ? '间谍对食人魔始终登记为邪恶' : '陌客本次登记为邪恶';
      const changed = eventsOf(entries, 'alignment.changed').some(item => item.seat === actorSeat);
      const informed = eventsOf(entries, 'information.received').some(item => item.recipientSeat === actorSeat
        && item.actualMessage.type === 'identity' && item.actualMessage.alignment === 'evil');
      return `${actorWho}选择${seatName(friend, reader)}作为朋友，${reason}，食人魔${changed ? '转为邪恶' : '阵营不变'}${informed ? '并获知自己的阵营' : ''}。`;
    }
  }
  if (reader.storyteller && start?.abilityKey === 'fear') {
    // A public announcement can split the resolution from the private choice.
    const resolution = result ?? eventOf(history.filter(item => item.actionId === actionId), 'action.resolved');
    const notified = eventsOf(entries, 'information.received').filter(item =>
      item.actualMessage.type === 'abilityChoice' && item.actualMessage.role === 'fearmonger');
    if (notified.length && resolution?.targetSeat !== undefined) {
      const recipients = joinSubjects(notified.map(item => item.recipientSeat), reader);
      const outcome = resolution.outcome === 'ineffective' ? '本次选择无效' : '维齐尔不能立即处决该玩家';
      return `${actorWho}选择了${seatName(resolution.targetSeat, reader)}，${recipients}已获知目标。${outcome}。`;
    }
  }
  const silenced = eventsOf(entries, 'information.received').find(item => item.actualMessage.type === 'preacherChosen');
  if (reader.storyteller && silenced && actorSeat !== undefined)
    return `${actorWho}选中了${seatName(silenced.recipientSeat, reader)}，使其失去能力。`;
  const instruction = eventsOf(entries, 'information.received').find(item => item.actualMessage.type === 'madnessAlignment');
  if (reader.storyteller && instruction?.actualMessage.type === 'madnessAlignment' && actorSeat !== undefined) {
    const { player, alignment } = instruction.actualMessage;
    return `${actorWho}要求${seatName(instruction.recipientSeat, reader)}疯狂地证明${seatName(player.seat, reader)}属于${factionName(alignment)}阵营。`;
  }
  if (start?.abilityKey === 'madness' && !choiceEvents.length && result && reader.selfSeat === undefined) {
    const targetName = result?.targetSeat !== undefined ? seatName(result.targetSeat, reader) : actorWho;
    if (start.role === 'jinweijun') return result.outcome === 'scheduled'
      ? `说书人认定${targetName}刚向他人表达求死意愿，裁定立即处决。`
      : `说书人核对了${targetName}当时的言论，未处决该玩家。`;
    return result?.outcome === 'scheduled'
      ? `说书人裁定${targetName}违背${journalRoleName(start.role)}的疯狂约束，立即执行处决。`
      : `说书人审核了${targetName}的疯狂表现，裁定不予处决。`;
  }

  // Madness night action (Cerenovus) when Storyteller views both choice and target's madness receipt:
  const madnessReceipt = eventsOf(entries, 'information.received').find(item => item.actualMessage.type === 'madness');
  if (start?.abilityKey === 'madness' && choiceEvents.length && madnessReceipt?.actualMessage.type === 'madness' && reader.selfSeat !== madnessReceipt.recipientSeat) {
    const targetLabel = seatName(madnessReceipt.recipientSeat, reader);
    const madRole = journalRoleName(madnessReceipt.actualMessage.role);
    return `${actorWho}要求${targetLabel}疯狂地证明自己是${madRole}（持续至第${madnessReceipt.actualMessage.untilDawn}天黎明）。`;
  }

  // Exorcist effective wake suppression with cross-seat Demon notice:
  const crossPlayerRoleReceipt = actorSeat !== undefined
    ? eventsOf(entries, 'information.received').find(item => item.recipientSeat !== actorSeat && item.actualMessage.type === 'playerRole')
    : undefined;
  if (start?.abilityKey === 'exorcise' && result?.outcome === 'effective' && crossPlayerRoleReceipt && reader.selfSeat !== crossPlayerRoleReceipt.recipientSeat) {
    const targetLabel = seatName(crossPlayerRoleReceipt.recipientSeat, reader);
    if (reader.storyteller && rolesAt(history, reader, entries[0]!.seq).get(crossPlayerRoleReceipt.recipientSeat) === 'yaggababble')
      return `${actorWho}对${targetLabel}驱魔。对方得知了驱魔人的身份，本夜无法杀人。`;
    return `${actorWho}对${targetLabel}驱魔。对方得知了驱魔人的身份，本夜不会因恶魔能力醒来。`;
  }

  const receipt = receivedSummary(entries, history, reader);
  const grimoire = entries.filter(entry => entry.event.type === 'grimoire.display');
  const misregistrations = eventsOf(entries, 'registration.resolved')
    .filter(item => JSON.stringify(item.before) !== JSON.stringify(item.after))
    .map(item => `（${registrationClause(item, reader, true)}）`);

  if (receipt) {
    const deaths = eventsOf(entries, 'death.resolved');
    const consequences = [
      ...deaths.map(death => sentence(deathOutcomeClause(death, actorSeat, reader, false))),
      ...summarizeEffectsAndStatuses(entries, reader),
      ...summarizePrivateStates(entries, reader),
      ...summarizeIdentityAndAlignment(entries, reader),
      ...entries.filter(entry => {
        const event = entry.event;
        return event.type === 'setup.applied'
          || event.type === 'rule.applied' && !(event.rule === 'abilityConsumed' && result) && event.rule !== 'appearedDead'
          || event.type === 'life.changed' && (event.alive || !deaths.some(death => death.seat === event.seat && death.outcome === 'killed'));
      })
        .map(entry => compactEntry(entry, reader)),
    ];
    const impairedReceipt = entries.some(({ event, seq }) => event.type === 'information.received' && event.channel === 'ability'
      && (actorSeat === undefined || event.recipientSeat === actorSeat) && historicalMalady(history, event.recipientSeat, seq));
    return `${[...new Set(consequences)].join('')}${receipt}${impairedReceipt ? '' : misregistrations.join('')}`;
  }

  if (grimoire.length) {
    const opened = grimoire.find(entry => entry.event.type === 'grimoire.display' && entry.event.state === 'opened');
    const authorized = eventOf(grimoire, 'grimoire.display');
    const ended = grimoire.at(-1)?.event;
    return !opened && authorized?.state === 'authorized' && ended?.type === 'grimoire.display' && ended.state === 'ended'
      ? `${subject(authorized.recipientSeat, undefined, reader)}获准查看魔典，本次未打开。`
      : compactEntry(opened ?? grimoire.at(-1)!, reader);
  }

  // Po charging (passed choice + scheduled outcome):
  if (choiceEvents.length === 1 && choiceEvents[0]!.type === 'choice.passed' && journalRoleName(choiceEvents[0]!.displayRole) === '珀') {
    if (reader.selfSeat === choiceEvents[0]!.chooserSeat) return '你选择本夜不袭击并蓄力。';
    if (result?.outcome === 'ineffective') return `${actorWho}选择本夜不袭击并蓄力，${cause}，蓄力未成功。`;
    return `${actorWho}选择本夜不袭击并蓄力，下个夜晚可袭击3名玩家。`;
  }

  const chosenSeats = choiceEvents.flatMap(item => item.type === 'choice.made' && 'seats' in item.selection ? item.selection.seats : []);
  const exchange = choiceEvents.find(item => item.choiceOperation === 'exchange');
  const source = reader.storyteller && exchange?.grantedByOther && start && actorSeat !== exchange.chooserSeat
    ? `${subject(actorSeat, start.role, reader)}发动能力，` : '';
  const summonTarget = reader.storyteller && start?.abilityKey === 'summon'
    ? eventsOf(entries, 'ruling.made').find(ruling => ruling.rule === 'choosePlayer' && ruling.role === 'summoner')?.answer : undefined;
  let choice = combinedChoicesClause(choiceEvents, reader, exchange ? undefined : roleOverride);
  if (start?.abilityKey === 'summon' && start.role === 'summoner') {
    const early = entries[0]?.phase === 'night' && entries[0].day === 1;
    const role = choiceEvents.flatMap(item => item.type === 'choice.made' && 'role' in item.selection ? [item.selection.role] : [])[0];
    if (early && choiceEvents.some(item => item.type === 'choice.passed'))
      return `${actorWho}本夜不提前召唤恶魔，保留第三夜的召唤机会。`;
    if (reader.storyteller && actorSeat === undefined && Array.isArray(summonTarget) && typeof summonTarget[0] === 'number') {
      const selected = eventsOf(entries, 'ruling.made').find(ruling => ruling.rule === 'chooseRole')?.answer;
      const demon = typeof selected === 'string' ? journalRoleName(selected) : '恶魔';
      choice = `说书人代行召唤师能力，选择让${seatName(summonTarget[0], reader)}成为${demon}`;
    } else if (role && chosenSeats.length === 1) {
      choice = `${actorWho}选择让${seatName(chosenSeats[0]!, reader)}${early ? '提前' : ''}成为${journalRoleName(role)}`;
    } else if (role && Array.isArray(summonTarget) && typeof summonTarget[0] === 'number') {
      choice = `${actorWho}选择了${journalRoleName(role)}，说书人指定${seatName(summonTarget[0], reader)}为召唤对象`;
    }
  }
  if (reader.storyteller && start?.role === 'hatter' && start.abilityKey === 'changeCharacters') {
    const picks = eventsOf(entries, 'choice.made').flatMap(event => 'role' in event.selection
      ? [{ seat: event.chooserSeat, role: event.selection.role }] : []);
    const holder = picks.find(pick => pick.role === 'lil-monsta');
    const replacement = holder && eventsOf(entries, 'identity.changed').find(change => change.seat === holder.seat);
    if (holder && replacement) {
      const others = choiceEvents.filter(event => event.chooserSeat !== holder.seat);
      const rest = combinedChoicesClause(others, reader);
      choice = `${rest ? sentence(rest) : ''}${seatName(holder.seat, reader)}选择照看小怪宝，并选择成为${journalRoleName(replacement.after)}`;
    }
    if (eventsOf(entries, 'identity.changed').some(change => change.after === 'legion'))
      choice = `${choice ? sentence(choice) : ''}帽匠换角产生军团，所有邪恶玩家一同变为军团`;
  }
  const attack = eventOf(entries, 'attack.declared');
  if (attack?.kind === 'pass' && !choice && !result && entries.every(({ event }) =>
    event.type === 'action.started' || event.type === 'attack.declared'
    || event.type === 'ruling.made' && event.rule === 'choosePlayer' && Array.isArray(event.answer) && !event.answer.length)) {
    return `${actorWho}本夜未袭击。`;
  }
  const delegatedAttack = reader.storyteller && attack?.selectedRole && attack.targets.length
    && eventsOf(entries, 'ruling.made').some(ruling => ruling.rule === 'choosePlayer' && Array.isArray(ruling.answer)
      && ruling.answer.length === attack.targets.length && ruling.answer.every((seat, index) => seat === attack.targets[index]));
  const choiceClause = choice && source + choice + (delegatedAttack ? `，说书人指定${joinNames(attack.targets, reader)}为目标` : '');

  const deaths = eventsOf(entries, 'death.resolved');
  const firstDeath = deaths[0];
  const commonDeath = deaths.length > 1 && firstDeath && firstDeath.sourceSeat !== null
    && new Set(deaths.map(d => d.seat)).size === deaths.length
    && deaths.every(d => d.sourceSeat === firstDeath.sourceSeat && d.outcome === 'killed' && !d.bypassedPreventions?.length
      && d.hostSeat === undefined && d.originActionId === firstDeath.originActionId && d.tags.join() === firstDeath.tags.join());
  if ((reader.storyteller || reader.settlement) && commonDeath && firstDeath
    && entries.every(item => ['action.started', 'action.resolved', 'death.resolved'].includes(item.event.type))) {
    return subject(firstDeath.sourceSeat ?? undefined, start?.role, reader) + '的能力导致' + joinNames(deaths.map(d => d.seat), reader) + '死亡。';
  }
  const effectAndStatusParts = summarizeEffectsAndStatuses(entries, reader);
  if (reader.storyteller) {
    for (const entry of entries) {
      if (entry.event.type === 'interaction.applied' && entry.event.stage === 'alignmentChange'
        && ['pit-hag-goon', 'pit-hag-ogre'].includes(entry.event.ruleId)) effectAndStatusParts.push(compactEntry(entry, reader));
    }
  }
  if (reader.storyteller && eventsOf(entries, 'interaction.applied').some(event =>
    event.stage === 'alignmentChange' && event.ruleId === 'boffin-goon')) {
    effectAndStatusParts.push('恶魔不能因科学怪人授予的莽夫能力转为善良，阵营不变。');
  }
  if (reader.storyteller && start?.role === 'vigormortis' && eventsOf(entries, 'interaction.applied').some(event =>
    event.ruleId === 'mastermind-vigormortis' && event.stage === 'abilityRetention') && deaths.some(death => death.outcome === 'killed'))
    effectAndStatusParts.push('死亡的主谋保留能力。');
  const privateStateParts = summarizePrivateStates(entries, reader);
  const identityParts = summarizeIdentityAndAlignment(entries, reader);
  const setupParts = entries.filter(entry => entry.event.type === 'setup.applied').map(entry => compactEntry(entry, reader));
  const ruleParts = entries.filter(entry =>
    entry.event.type === 'rule.applied' && !(entry.event.rule === 'abilityConsumed' && result) && entry.event.rule !== 'appearedDead'
  ).map(entry => compactEntry(entry, reader));
  const summonedZombuul = start?.abilityKey === 'summon'
    ? eventsOf(entries, 'identity.changed').find(change => change.after === 'zombuul')?.seat : undefined;
  const revivalParts = entries.flatMap(entry => {
    const change = entry.event;
    if (change.type !== 'life.changed' || !change.alive) return [];
    if (change.seat === summonedZombuul) {
      identityParts.push(seatName(change.seat, reader) + '视为已死亡一次，仍显示为死亡。');
      return [];
    }
    return [compactEntry(entry, reader)];
  });
  const standaloneLifeDeaths = entries.filter(entry =>
    entry.event.type === 'life.changed' && !entry.event.alive &&
    !deaths.some(death => death.seat === (entry.event as EventOf<'life.changed'>).seat && death.outcome === 'killed')
  ).map(entry => compactEntry(entry, reader));

  const hasConsequences = deaths.length > 0 || effectAndStatusParts.length > 0 || privateStateParts.length > 0
    || identityParts.length > 0 || setupParts.length > 0 || ruleParts.length > 0 || revivalParts.length > 0 || standaloneLifeDeaths.length > 0;

  if (choiceClause && result?.abilityKey === 'master' && result.outcome === 'ineffective' && reader.storyteller
    && entries.every(({ event }) => ['action.started', 'choice.made', 'action.resolved', 'ruling.made'].includes(event.type)
      || event.type === 'privateState.changed' && event.key === 'master' && event.state === 'ended')) {
    const expired = eventOf(entries, 'privateState.changed');
    const previous = expired && !chosenSeats.includes(expired.targetSeat) ? `，原主人${seatName(expired.targetSeat, reader)}不再影响其投票` : '';
    return `${choiceClause}，${cause}，本次选择无效${previous}。`;
  }

  // Choice + ineffective with no state/death consequences -> single clean sentence:
  if (choiceClause && result?.outcome === 'ineffective' && !hasConsequences && reader.selfSeat === undefined) {
    const actionLabel = abilityLabel(result.abilityKey);
    return `${choiceClause}，${cause}，${actionLabel}无效。${misregistrations.join('')}`;
  }

  // Choice + noChange with no state/death consequences -> role-specific explanation:
  if (choiceClause && result?.outcome === 'noChange' && !hasConsequences && reader.selfSeat === undefined) {
    const targetLabel = result.targetSeat !== undefined ? seatName(result.targetSeat, reader) : '目标';
    if (result.abilityKey === 'gamble') return `${choiceClause}，猜测正确，未造成死亡。${misregistrations.join('')}`;
    if (result.abilityKey === 'exorcise') return `${choiceClause}，${targetLabel}未被视为恶魔，未产生效果。${misregistrations.join('')}`;
    if (result.abilityKey === 'charm') return `${choiceClause}，${targetLabel}未被视为恶魔，未发生身份交换。${misregistrations.join('')}`;
    if (result.abilityKey === 'transform') return `${choiceClause}，因该角色已在场，未发生角色变化。${misregistrations.join('')}`;
    if (result.abilityKey === 'inebriate') return `${choiceClause}，因该角色不在场，未产生效果。${misregistrations.join('')}`;
    if (result.abilityKey === 'resurrect') {
      const why = result.reason === 'notDead' ? '并非死亡状态' : '未被视为镇民';
      return `${choiceClause}，因${targetLabel}${why}，复活失败。${misregistrations.join('')}`;
    }
    if (result.abilityKey === 'shot') {
      return `${actorWho}向${targetLabel}开枪，因${targetLabel}未被视为恶魔，未造成死亡。${misregistrations.join('')}`;
    }
    return `${choiceClause}，未产生变化。${misregistrations.join('')}`;
  }

  // Choice + death(s) (e.g. Demon attack, Assassin, Gambler wrong guess, Godfather):
  const parts: string[] = [];
  let choiceEmitted = false;
  if (choiceClause && deaths.length > 0) {
    if (delegatedAttack && deaths.length === attack.targets.length && deaths.every((death, index) =>
      death.seat === attack.targets[index] && death.outcome === 'killed' && death.sourceSeat === actorSeat && !death.bypassedPreventions?.length)) {
      parts.push(`${choice}，说书人指定的${joinNames(attack.targets, reader)}死亡。`);
    } else if (reader.storyteller && commonDeath && firstDeath?.sourceSeat === actorSeat && attack?.kind === 'attack'
      && !attack.selectedRole && deaths.length === chosenSeats.length && deaths.every((death, i) => death.seat === chosenSeats[i])) {
      parts.push(`${actorWho}袭击了${joinNames(chosenSeats, reader)}，${deaths.length}人全部死亡。`);
    } else if (reader.storyteller && (attack && !attack.selectedRole || start?.abilityKey === 'assassinate') && chosenSeats.length === 1 && deaths.length === 1
      && firstDeath && firstDeath.seat === chosenSeats[0] && firstDeath.sourceSeat === actorSeat
      && !firstDeath.bypassedPreventions?.length && firstDeath.hostSeat === undefined
      && (firstDeath.outcome === 'killed' || firstDeath.outcome === 'prevented' && firstDeath.preventedBy?.length
        && firstDeath.preventedBy.every(p => p.seat !== firstDeath.seat))) {
      const result = firstDeath.outcome === 'killed' ? `${firstDeath.seat === actorSeat ? '自己' : '对方'}死亡`
        : `${protectionNames(firstDeath, reader)}阻止了这次死亡`;
      parts.push(`${choiceClause}，${result}。`);
    } else if (result?.abilityKey === 'gamble' && deaths.length === 1 && deaths[0]!.seat === actorSeat && deaths[0]!.outcome === 'killed') {
      parts.push(`${choiceClause}，猜测错误，${seatName(actorSeat, reader)}死亡。`);
    } else {
      const deathClauses = commonDeath && firstDeath?.sourceSeat === actorSeat
        ? [joinNames(deaths.map(d => d.seat), reader) + '死亡']
        : deaths.map(death => deathOutcomeClause(death, actorSeat, reader, true));
      parts.push(`${choiceClause}，${deathClauses.join('；')}。`);
    }
    choiceEmitted = true;
  } else if (choiceClause && revivalParts.length === 1 && chosenSeats.length === 1 && entries.some(e => e.event.type === 'life.changed' && e.event.alive && e.event.seat === chosenSeats[0])) {
    parts.push(`${actorWho}复活了${seatName(chosenSeats[0]!, reader)}。`);
    choiceEmitted = true;
  } else if (choiceClause) {
    const coveredSeats = new Set<number>([
      ...eventsOf(entries, 'privateState.changed').filter(s => s.state === 'active').map(s => s.targetSeat),
      ...eventsOf(entries, 'effect.changed').filter(e => e.state === 'active').map(e => e.targetSeat),
    ]);
    const confirmedChoice = result?.outcome === 'effective' && chosenSeats.length > 0 && chosenSeats.every(seat => coveredSeats.has(seat));
    if (result?.outcome === 'effective' && result.abilityKey === 'transform' && identityParts.length === 1) {
      parts.push(`${actorWho}使${identityParts[0]}`);
      identityParts.length = 0;
      choiceEmitted = true;
    } else if (!confirmedChoice) {
      parts.push(sentence(choiceClause));
      choiceEmitted = true;
    }
  }

  if (!choiceEmitted || deaths.length === 0) {
    for (const death of deaths) parts.push(sentence(deathOutcomeClause(death, actorSeat, reader, false)));
  }

  // Pukka scheduled poison: combine effect + scheduled into one sentence instead of two!
  if (result?.outcome === 'scheduled' && result.abilityKey === 'poison' && effectAndStatusParts.length === 1) {
    parts.push(effectAndStatusParts[0]!.replace(/。$/u, '，将在后续夜晚结算致死。'));
  } else {
    parts.push(...effectAndStatusParts);
  }

  parts.push(...privateStateParts, ...identityParts, ...setupParts, ...ruleParts);
  if (!(choiceEmitted && revivalParts.length === 1 && chosenSeats.length === 1)) {
    parts.push(...revivalParts);
  }
  parts.push(...standaloneLifeDeaths);

  if (result && !grimoire.length) {
    const concrete = deaths.length > 0 || effectAndStatusParts.length > 0 || privateStateParts.length > 0
      || identityParts.length > 0 || setupParts.length > 0 || ruleParts.length > 0 || revivalParts.length > 0;
    const pukkaCombined = result.outcome === 'scheduled' && result.abilityKey === 'poison' && effectAndStatusParts.length === 1;
    const choiceAlreadyDescribed = choiceEmitted && (['effective', 'passed'].includes(result.outcome)
      || result.outcome === 'scheduled' && result.abilityKey === 'observe');
    if (!pukkaCombined && !choiceAlreadyDescribed && (!concrete || result.outcome === 'ineffective' || result.outcome === 'scheduled')) {
      let text = compactEntry(resultEntry!, reader);
      if (start?.mode === 'simulated') text = text.replace('（醉酒或中毒）', '（模拟能力）');
      else if (malady) text = text.replace('（醉酒或中毒）', `（当时${malady}）`);
      parts.push(text);
    }
  }

  if (misregistrations.length) parts.push(misregistrations.join(''));

  if (!parts.length) {
    const informative = entries.filter(entry => entry.event.type !== 'action.started');
    if (informative.length) parts.push(...informative.map(entry => compactEntry(entry, reader)));
    else if (start) parts.push(compactEntry(entries[0]!, reader));
  }
  return [...new Set(parts)].join('');
}

function ownerOf(entry: JournalEntry): number | undefined {
  const event = entry.event;
  if (event.type === 'information.received' || event.type === 'grimoire.display') return event.recipientSeat;
  if (event.type === 'choice.made' || event.type === 'choice.passed') return event.chooserSeat;
  return entry.actorSeat;
}

function makeRow(entries: JournalEntry[], text: string): JournalSummary {
  return { id: entries[0]!.id, entries, text, categories: [...new Set(entries.map(entry => entry.category))] };
}

function renderDawnRow(entries: readonly JournalEntry[], reader: JournalReader): string {
  const deaths = entries.flatMap(entry => entry.event.type === 'life.announced' && !entry.event.alive ? [entry.event.seat] : []);
  const revivals = entries.flatMap(entry => entry.event.type === 'life.announced' && entry.event.alive ? [entry.event.seat] : []);
  const clauses = [
    deaths.length ? `昨夜${joinSubjects(deaths, reader)}死亡` : '',
    revivals.length ? `${deaths.length ? '' : '昨夜'}${joinSubjects(revivals, reader)}复活` : '',
  ].filter(Boolean);
  return clauses.length ? `天亮了，${clauses.join('，')}。` : '天亮了，昨夜无人死亡。';
}

/** A redirected attack is one event for the reader, even though the target runs a nested ability. */
function redirectedAttack(attack: JournalEntry[], redirect: JournalEntry[], reader: JournalReader): string | undefined {
  const transfer = eventOf(redirect, 'rule.applied');
  if (transfer?.rule !== 'redirect' || transfer.targetSeat === undefined) return;
  const parent = eventOf(redirect, 'action.started')?.parentActionId;
  if (!parent || !attack.some(entry => entry.actionId === parent)) return;
  const [blocked, other] = eventsOf(attack, 'death.resolved');
  const [substitute, extra] = eventsOf(redirect, 'death.resolved');
  if (!blocked || other || !substitute || extra || blocked.outcome !== 'prevented'
    || blocked.sourceSeat === null || blocked.sourceSeat !== substitute.sourceSeat || substitute.seat !== transfer.targetSeat
    || !blocked.preventedBy?.some(p => p.seat === blocked.seat && p.role === transfer.role)) return;
  const [choice, more] = eventsOf(attack, 'choice.made');
  if (!choice || more || choice.chooserSeat !== blocked.sourceSeat || !('seats' in choice.selection)
    || choice.selection.seats.length !== 1 || choice.selection.seats[0] !== blocked.seat) return;
  if ([...attack, ...redirect].some(entry => !['action.started', 'action.resolved', 'choice.made', 'rule.applied',
    'attack.declared', 'ruling.made', 'death.resolved', 'life.changed'].includes(entry.event.type))) return;
  const attacker = subject(choice.chooserSeat, choice.displayRole, reader);
  const target = subject(blocked.seat, transfer.role, reader);
  const replacement = seatName(substitute.seat, reader);
  const result = substitute.outcome === 'killed' && !substitute.bypassedPreventions?.length
    ? `${replacement}代为死亡`
    : `死亡转移给${replacement}，${deathOutcomeClause(substitute, blocked.sourceSeat, reader, true)}`;
  return `${attacker}袭击了${target}，${result}。`;
}

// A prevention can be recorded just before the death or after its action
// envelope. Link only adjacent, matching results with no other consequences.
function foldProtectionRows(rows: JournalSummary[]): JournalSummary[] {
  const output: JournalSummary[] = [];
  for (const row of rows) {
    const last = output.at(-1);
    const a = last?.entries[0];
    const b = row.entries[0]!;
    if (last && a && a.day === b.day && a.phase === b.phase) {
      const [effect, detail] = eventOf(last.entries, 'death.resolved') ? [last, row] : [row, last];
      const death = eventOf(effect.entries, 'death.resolved');
      const result = eventOf(detail.entries, 'action.resolved');
      if (death?.outcome === 'prevented' && result?.outcome === 'effective' && result.targetSeat === death.seat
        && death.preventedBy?.some(p => p.role === result.role && p.seat === detail.entries[0]?.actorSeat)
        && detail.entries.every(({ event }) => event.type === 'action.started' || event.type === 'action.resolved'
          || event.type === 'rule.applied' && event.rule === 'abilityConsumed' || event.type === 'ruling.made')) {
        output[output.length - 1] = makeRow([...detail.entries, ...effect.entries], effect.text);
        continue;
      }
    }
    output.push(row);
  }
  return output;
}

// A public notice can split one action into a choice, an announcement and a
// successful completion. Keep the public event for filtering and inspection.
function foldActionOutcomes(rows: JournalSummary[]): JournalSummary[] {
  const output: JournalSummary[] = [];
  const actions = new Map<string, number>();
  const observations = new Map<number, number>();
  for (const row of rows) {
    const first = row.entries[0]!;
    const result = eventOf(row.entries, 'action.resolved');
    const id = first.actionId;
    const index = id ? actions.get(id) : undefined;
    const earlier = index === undefined ? undefined : output[index];
    const samePeriod = (other: JournalSummary) =>
      other.entries[0]?.day === first.day && other.entries[0]?.phase === first.phase;
    const previous = output.at(-1);
    // While the night is running the choice and public notice are delivered
    // before the private ruling. Fold on the facts already visible to this reader.
    if (previous && samePeriod(previous) && first.event.type === 'ability.announced'
      && first.event.text === '恐惧之灵选择了一名新玩家。'
      && previous.entries.some(({ event }) => event.type === 'choice.made' && event.displayRole === 'fearmonger')) {
      output[output.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
      continue;
    }
    if (earlier && samePeriod(earlier) && result?.outcome === 'effective'
      && row.entries.every(item => item.event.type === 'action.resolved')) {
      const target = result.targetSeat;
      const chosen = earlier.entries.some(({ event }) => event.type === 'choice.made'
        && event.chooserSeat === first.actorSeat && 'seats' in event.selection
        && target !== undefined && event.selection.seats.includes(target));
      const killed = earlier.entries.some(({ event }) => event.type === 'death.resolved'
        && event.outcome === 'killed' && event.seat === target);
      if (chosen || killed) {
        output[index!] = makeRow([...earlier.entries, ...row.entries], earlier.text);
        continue;
      }
    }
    if (first.actorSeat !== undefined && result?.abilityKey === 'observe' && result.outcome === 'scheduled')
      observations.set(first.actorSeat, output.length);
    if (first.actorSeat !== undefined && result?.abilityKey === 'malady-death' && result.outcome === 'effective') {
      const at = observations.get(first.actorSeat);
      const observed = at === undefined ? undefined : output[at];
      if (observed && samePeriod(observed) && eventOf(observed.entries, 'action.resolved')?.targetSeat === result.targetSeat
        && eventOf(row.entries, 'death.resolved')?.outcome === 'killed') {
        output[at!] = makeRow([...observed.entries, ...row.entries],
          observed.text.replace(/。$/u, '，因对方醉酒或中毒而死亡。'));
        continue;
      }
    }
    if (id) actions.set(id, output.length);
    output.push(row);
  }
  return output;
}

/** Deferred setup deals in seat order, outside the originating action. Before
 * the night commits, the host sees only the indexed choices and deliveries.
 * Require an exact match and consume each recipient at most once. */
function matchesAssignmentReceipt(previous: JournalSummary, current: JournalEntry) {
  const { event, actionId } = current;
  if (current.day !== 0 || current.phase !== 'night' || event.type !== 'information.received'
    || event.channel !== 'setup' || event.actualMessage.type !== 'identity' || event.actualMessage.alignment !== 'evil') return false;
  const entries = previous.entries;
  const source = entries[0]?.actionId;
  if (!source || actionId && actionId !== source
    || eventsOf(entries, 'information.received').some(item => item.recipientSeat === event.recipientSeat)) return false;
  const { recipientSeat, actualMessage } = event;
  const result = eventOf(entries, 'action.resolved');
  if (result) return result.abilityKey === 'assignMinions' && result.outcome === 'effective'
    && eventsOf(entries, 'identity.changed').some(change => change.seat === recipientSeat && change.after === actualMessage.role);
  const plan = assignmentChoices(eventsOf(entries, 'choice.made'));
  return !!plan && plan.roles.length === plan.seats.length && plan.roles[plan.seats.indexOf(recipientSeat)] === actualMessage.role;
}

function combineAdjacentRows(rows: JournalSummary[], readerAt: (seq: number) => JournalReader, history: readonly JournalEntry[]): JournalSummary[] {
  const combined: JournalSummary[] = [];
  for (const row of rows) {
    const previous = combined.at(-1);
    const current = row.entries[0]!;
    const reader = readerAt(current.seq);
    const prior = previous?.entries.at(-1);
    const event = current.event;
    if (!previous || !prior || current.day !== prior.day || current.phase !== prior.phase) {
      combined.push(row);
      continue;
    }

    if (event.type === 'ability.announced' && event.fact?.key === 'banshee.activation' && event.fact.value === true) {
      const seat = event.fact.seat;
      const publicDeath = prior.event.type === 'life.announced' && !prior.event.alive && prior.event.seat === seat;
      const attack = publicDeath ? combined.at(-2) : previous;
      const resolved = attack && eventsOf(attack.entries, 'death.resolved').some(item => item.seat === seat && item.outcome === 'killed');
      const choice = attack && eventOf(attack.entries, 'choice.made');
      const chosen = choice && 'seats' in choice.selection && choice.selection.seats.length === 1 && choice.selection.seats[0] === seat;
      if (attack && reader.storyteller && (resolved || publicDeath && chosen && attack.entries[0]?.day === current.day
        && attack.entries[0]?.phase === current.phase)) {
        if (publicDeath) combined.pop();
        const death = resolved ? attack.text.replace(/。$/u, '') : attack.text.replace(/。$/u, '，对方死亡');
        combined[combined.length - 1] = makeRow([...attack.entries, ...(publicDeath ? previous.entries : []), ...row.entries],
          death + '并触发报丧女妖的能力。');
        continue;
      }
      if (publicDeath) {
        combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], row.text);
        continue;
      }
    }
    if ((reader.storyteller || reader.settlement) && prior.event.type === 'public.claim'
      && prior.event.claim.type === 'custom' && prior.event.claim.tag === 'klutz'
      && row.entries.every(item => ['action.started', 'action.resolved'].includes(item.event.type))) {
      const { seat, claim } = prior.event;
      if (row.entries.some(item => item.actorSeat === seat && item.event.type === 'action.resolved'
        && item.event.role === 'klutz' && item.event.targetSeat === Number(claim.text) && item.event.outcome === 'effective')) {
        combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
        continue;
      }
    }

    if (reader.storyteller && prior.event.type === 'public.claim' && prior.event.claim.type === 'roleGuess'
      && prior.event.claim.ability === 'damsel' && row.entries.some(item => item.event.type === 'action.resolved'
        && item.event.role === 'damsel' && item.event.abilityKey === 'guess')
      && row.entries.every(item => ['action.started', 'action.resolved'].includes(item.event.type))) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
      continue;
    }

    const redirected = (reader.storyteller || reader.settlement) && redirectedAttack(previous.entries, row.entries, reader);
    if (redirected) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], redirected);
      continue;
    }

    if (reader.storyteller && row.entries.length === 1 && matchesAssignmentReceipt(previous, current)) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
      continue;
    }
    // Both providers of a jinx may record the same claim. Only collapse the
    // contiguous chain that agrees with the actual verdict, keeping its evidence.
    if ((reader.storyteller || reader.settlement) && event.type === 'game.ended') {
      let start = combined.length;
      let verdict: string | undefined;
      let transformed = false;
      while (start > 0) {
        const candidate = combined[start - 1]!;
        const entry = candidate.entries[0]!;
        if (candidate.entries.length !== 1 || entry.day !== current.day || entry.phase !== current.phase) break;
        const fact = entry.event;
        if (fact.type === 'rule.applied' && fact.winner === event.winner && fact.rule === event.reason) {
          verdict ??= candidate.text;
          transformed ||= fact.abilityKey === 'winTransform';
        } else if (transformed && fact.type === 'rule.applied' && fact.abilityKey === 'winClaim'
          && fact.winner && fact.winner !== event.winner) {
          const cause = verdictReasonText(fact.rule, fact.winner);
          if (!cause) break;
          verdict = `${cause}。${verdict}`;
          start--;
          break;
        } else if (!verdict || fact.type !== 'interaction.applied' || fact.stage !== 'winCondition') break;
        start--;
      }
      if (verdict) {
        const facts = combined.splice(start).flatMap(item => item.entries);
        combined.push(makeRow([...facts, ...row.entries], verdict));
        continue;
      }
    }
    if (reader.storyteller && event.type === 'execution.resolved' && event.died
      && previous.entries.some(item => item.event.type === 'rule.applied' && item.event.rule === 'appearedDead'
        && item.event.targetSeat === event.seat)) {
      const initial = combined.at(-2);
      const transition = initial?.entries.length === 1 ? initial.entries[0] : undefined;
      const includeTransition = transition?.day === current.day && transition.phase === current.phase
        && transition.event.type === 'life.changed' && !transition.event.alive && transition.event.seat === event.seat;
      const facts = combined.splice(includeTransition ? -2 : -1).flatMap(item => item.entries);
      combined.push(makeRow([...facts, ...row.entries], `${seatName(event.seat, reader)}被处决，首次死亡后仍然存活，对外显示为死亡。`));
      continue;
    }
    if (reader.storyteller && prior.event.type === 'public.claim' && prior.event.claim.type === 'custom'
      && prior.event.claim.tag === 'psychopath') {
      const [death, extra] = eventsOf(row.entries, 'death.resolved');
      if (!extra && death?.seat === Number(prior.event.claim.text) && death.sourceSeat === prior.event.seat
        && row.entries.every(({ event }) => ['death.resolved', 'action.started', 'action.resolved', 'ruling.made', 'rule.applied'].includes(event.type))
        && !death.bypassedPreventions?.length && death.hostSeat === undefined
        && (death.outcome === 'killed' || death.outcome === 'prevented' && death.preventedBy?.length === 1
          && death.preventedBy[0]!.seat === death.seat)) {
        const outcome = death.outcome === 'killed' ? '对方死亡' : '对方凭自身能力免于死亡';
        combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text.replace(/。$/u, '') + '，' + outcome + '。');
        continue;
      }
    }
    if (reader.storyteller && event.type === 'execution.resolved' && !event.died
      && eventsOf(previous.entries, 'death.resolved').length === 1
      && previous.entries.every(({ event }) => ['death.resolved', 'action.started', 'action.resolved', 'rule.applied', 'ruling.made'].includes(event.type))
      && prior.event.type === 'death.resolved' && prior.event.outcome === 'prevented' && prior.event.tags.includes('execution')
      && prior.event.seat === event.seat && prior.event.preventedBy?.length) {
      const protection = prior.event.preventedBy.length === 1 && prior.event.preventedBy[0]!.seat === event.seat
        ? journalRoleName(prior.event.preventedBy[0]!.role) : protectionNames(prior.event, reader);
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries],
        `${seatName(event.seat, reader)}被处决，因${protection}的保护未死亡。`);
      continue;
    }
    if (reader.storyteller && event.type === 'execution.resolved' && event.died
      && previous.entries.some(item => item.event.type === 'rule.applied' && item.event.rule === 'immediateExecution')
      && eventsOf(previous.entries, 'action.resolved').some(result => result.targetSeat === event.seat)) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text.replace(/被处决。$/u, '被处决并死亡。'));
      continue;
    }
    if (reader.storyteller && prior.event.type === 'nomination.made'
      && row.entries.some(item => item.event.type === 'rule.applied' && item.event.rule === 'immediateExecution')
      && row.entries.some(item => item.event.type === 'action.started' && item.event.role === 'virgin')
      && eventsOf(row.entries, 'action.resolved').some(result => prior.event.type === 'nomination.made' && result.targetSeat === prior.event.nominator)) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], row.text);
      continue;
    }
    // Public delivery may split a single multi-target action into many rows.
    if ((reader.storyteller || reader.settlement) && event.type === 'death.resolved' && event.sourceSeat !== null && event.outcome === 'killed'
      && !event.bypassedPreventions?.length && current.actionId && current.actionId === prior.actionId
      && [...previous.entries, ...row.entries].every(item => item.event.type === 'death.resolved'
        && item.event.hostSeat === undefined && item.event.originActionId === event.originActionId && item.event.tags.join() === event.tags.join()
        && item.event.outcome === 'killed' && item.event.sourceSeat === event.sourceSeat && !item.event.bypassedPreventions?.length)) {
      const all = [...previous.entries, ...row.entries];
      combined[combined.length - 1] = makeRow(all, seatName(event.sourceSeat, reader) + '的能力导致'
        + joinNames(eventsOf(all, 'death.resolved').map(d => d.seat), reader) + '死亡。');
      continue;
    }

    // 1. Dawn phase change + consecutive dawn life announcements:
    const previousFirst = previous.entries[0]!;
    if (row.entries.length === 1 && event.type === 'life.announced' && event.atDawn !== false
      && (event.atDawn || !previous.entries.some(item => item.event.type === 'life.announced' && item.event.atDawn))
      && previousFirst.event.type === 'phase.changed' && previousFirst.event.stage === 'dawn'
      && previous.entries.every((item, idx) => idx === 0 || item.event.type === 'life.announced')) {
      const mergedEntries = [...previous.entries, ...row.entries];
      combined[combined.length - 1] = makeRow(mergedEntries, renderDawnRow(mergedEntries, reader));
      continue;
    }

    // A concealed tally has a public receipt as well as a private result.
    if (reader.storyteller && event.type === 'vote.completed' && prior.event.type === 'vote.settled'
      && prior.event.nominee === event.nominee && prior.event.nominator === event.nominator) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
      continue;
    }

    // Only collapse adjacent nominations. A trigger (for example a death)
    // between nomination and voting needs its cause to appear first.
    if (event.type === 'vote.settled') {
      const cast = prior.event.type === 'vote.cast' && prior.event.nominee === event.nominee ? prior.event : undefined;
      const priorVote = combined.at(cast ? -2 : -1);
      const invalidation = priorVote?.entries.length === 1 ? eventOf(priorVote.entries, 'rule.applied') : undefined;
      const legion = event.invalidated && invalidation?.rule === 'nominationInvalidated' && invalidation.role === 'legion'
        && invalidation.targetSeat === event.nominee && priorVote?.entries[0]?.day === current.day
        && priorVote.entries[0].phase === current.phase;
      const adjacent = legion ? combined.at(cast ? -3 : -2) : priorVote;
      const matches = (entry?: JournalEntry) => entry?.event.type === 'nomination.made'
        && entry.day === current.day && entry.phase === current.phase
        && entry.event.nominator === event.nominator && entry.event.nominee === event.nominee;
      const merge = matches(adjacent?.entries[0]);
      const separate = (reader.settlement || reader.storyteller) && !merge && combined.some(item => matches(item.entries[0]));
      if (legion || cast || merge || separate) {
        const joined = [...row.entries];
        if (cast) joined.unshift(...combined.pop()!.entries);
        if (legion) joined.unshift(...combined.pop()!.entries);
        if (merge) joined.unshift(...combined.pop()!.entries);
        combined.push(makeRow(joined, voteSettledText(event, reader, cast, !separate, legion)));
        continue;
      }
    }

    // A death may trigger a change of role before the public outcome arrives.
    // Match the declaration by intent, leaving independent consequences in place.
    if (event.type === 'declaration.resolved' && event.ability === 'slayer') {
      const index = combined.findLastIndex(({ entries: [first] }) => first?.phase === current.phase && first.day === current.day
        && first.event.type === 'public.claim' && first.event.claim.type === 'slayer'
        && first.event.claim.intentId === event.intentId && first.event.seat === event.actor && first.event.claim.target === event.target);
      const claim = combined[index];
      if (claim && claim.entries.length === 1) {
        const hit = combined[index + 1];
        const deaths = hit && eventsOf(hit.entries, 'death.resolved');
        const death = deaths?.[0];
        const linked = reader.storyteller && event.died && hit && deaths?.length === 1 && death?.outcome === 'killed'
          && death.seat === event.target && death.sourceSeat === event.actor && !death.bypassedPreventions?.length
          && hit.entries.every(({ event: fact }) => fact.type === 'death.resolved'
            || fact.type === 'rule.applied' && fact.rule === 'abilityConsumed' && fact.abilityKey === 'shot'
            || (fact.type === 'action.started' || fact.type === 'action.resolved') && fact.abilityKey === 'shot');
        const facts = linked ? combined.splice(index + 1, 1)[0]!.entries : [];
        const text = claim.text.replace(/。$/u, '') + (event.died
          ? event.actor === event.target ? '，自己死亡。' : '，对方死亡。' : '，无事发生。');
        combined[index] = makeRow([...claim.entries, ...facts, ...row.entries], text);
        continue;
      }
    }
    if (event.type === 'life.announced' && !event.alive &&
      ((prior.event.type === 'execution.resolved' && prior.event.died && prior.event.seat === event.seat) ||
       (prior.event.type === 'declaration.resolved' && prior.event.died && prior.event.target === event.seat))) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
      continue;
    }

    // 4. Unlinked dusk/dawn effect expirations & status recoveries (e.g. Sailor, Innkeeper, Courtier, Minstrel, Poisoner):
    if (!current.actionId && !prior.actionId
      && (event.type === 'effect.changed' || event.type === 'status.changed')
      && previous.entries.every(item => !item.actionId && (item.event.type === 'effect.changed' || item.event.type === 'status.changed'))) {
      const effects = eventsOf(previous.entries, 'effect.changed');
      const canMergeEffect = event.type === 'effect.changed' && effects.length > 0
        && effects[0]!.sourceSeat === event.sourceSeat && effects[0]!.role === event.role
        && effects[0]!.kind === event.kind && effects[0]!.state === event.state;
      const canMergeStatus = event.type === 'status.changed' && effects.some(eff => eff.targetSeat === event.seat);
      if (canMergeEffect || canMergeStatus) {
        const mergedEntries = [...previous.entries, ...row.entries];
        combined[combined.length - 1] = makeRow(mergedEntries, summarizeEffectsAndStatuses(mergedEntries, reader).join(''));
        continue;
      }
    }

    // 5. Unlinked simultaneous privateState expirations (e.g. Innkeeper's two protections ending at dawn):
    if (!current.actionId && !prior.actionId && event.type === 'privateState.changed'
      && previous.entries.every(item => !item.actionId && item.event.type === 'privateState.changed'
        && item.event.ownerSeat === event.ownerSeat && item.event.role === event.role
        && item.event.key === event.key && item.event.state === event.state)) {
      const mergedEntries = [...previous.entries, ...row.entries];
      combined[combined.length - 1] = makeRow(mergedEntries, summarizePrivateStates(mergedEntries, reader).join(''));
      continue;
    }

    // 6. Action-linked identity receipt right after an action row that already recorded that seat's role/alignment change:
    if (reader.selfSeat === undefined && row.entries.length === 1 && current.actionId && prior.actionId === current.actionId
      && event.type === 'information.received' && event.channel === 'setup' && event.actualMessage.type === 'identity'
      && previous.entries.some(item =>
        (item.event.type === 'identity.changed' && item.event.seat === event.recipientSeat) ||
        (item.event.type === 'alignment.changed' && item.event.seat === event.recipientSeat))) {
      const mergedEntries = [...previous.entries, ...row.entries];
      combined[combined.length - 1] = makeRow(mergedEntries, actionSummary(mergedEntries, history, { ...reader, selfSeat: undefined }));
      continue;
    }

    // 7. Drop redundant Fortune Teller choice-only row when immediately followed by its demonAmongTwo receipt:
    if (event.type === 'information.received' && event.actualMessage.type === 'demonAmongTwo'
      && previous.entries.every(item => item.event.type === 'choice.made' || item.event.type === 'action.started')
      && previous.entries.some(item => item.event.type === 'choice.made' && item.event.chooserSeat === event.recipientSeat
        && selectedMessageTargets([item.event], event.actualMessage))) {
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], row.text);
      continue;
    }

    combined.push(row);
  }
  return combined;
}

/**
 * In the final review a death and the public announcement of that same death
 * describe one transition. A revival or a new phase starts a new sequence.
 * Never look outside the authorized entries, or rewrite the original journal.
 */
function storytellerEntries(entries: readonly JournalEntry[], settlement: boolean) {
  const removed = new Set<string>();
  const changes = new Map<number, JournalEntry[]>();
  const takeovers = new Map<number, string>();
  const trials = new Set<number>();
  const executionAtDeath = new Map<string, JournalEntry>();
  let phase = '';
  for (const entry of entries) {
    const period = entry.phase + entry.day;
    if (period !== phase) { changes.clear(); phase = period; }
    const event = entry.event;
    if (event.type === 'identity.changed' || event.type === 'status.changed' || event.type === 'life.changed')
      takeovers.delete(event.seat);
    // The link interception already explains the extra day. Repeated win
    // evaluations are internal checks, including the check at the verdict.
    if (event.type === 'interaction.applied' && event.stage === 'winCondition') {
      if (event.ruleId === 'lleech-mastermind') removed.add(entry.id);
      if (event.ruleId === 'al-hadikhia-mastermind') {
        if (trials.has(entry.day)) removed.add(entry.id);
        trials.add(entry.day);
      }
    }
    if (event.type === 'interaction.applied' && event.stage === 'winCondition' && entry.actorSeat !== undefined
      && (event.ruleId === 'preacher-summoner' || event.ruleId === 'summoner-courtier')) {
      if (takeovers.get(entry.actorSeat) === event.ruleId) removed.add(entry.id);
      takeovers.set(entry.actorSeat, event.ruleId);
      continue;
    }
    if (event.type === 'rule.applied' && event.rule === 'system-information-requested'
      || settlement && event.type === 'ruling.made' && event.rule === 'freeform' && event.abilityKey === 'decision' && event.answer === true
      || settlement && event.type === 'privateState.changed' && event.state === 'ended' && event.key === 'protection') {
      removed.add(entry.id);
      continue;
    }
    if (event.type !== 'life.changed' && event.type !== 'life.announced' && event.type !== 'death.resolved' && event.type !== 'execution.resolved') continue;
    if ('alive' in event && event.alive) { changes.delete(event.seat); continue; }
    if (event.type === 'death.resolved' && event.outcome !== 'killed' || event.type === 'execution.resolved' && !event.died) continue;
    const records = changes.get(event.seat) ?? [];
    records.push(entry);
    changes.set(event.seat, records);
    const death = records.find(item => item.event.type === 'death.resolved');
    const execution = records.find(item => item.event.type === 'execution.resolved');
    // Reactions can finish before the death that triggered them. Keep each
    // resolved death at its own life transition, even when the chain unwinds in reverse.
    if (!execution && death && records[0]?.event.type === 'life.changed') {
      executionAtDeath.set(records[0].id, death);
      removed.add(death.id);
    }
    // Execution results arrive after death triggers have settled. Anchor their
    // summary to the original death, before any resulting chain, for this life only.
    if (execution && records[0] !== execution) {
      const first = records[0]!;
      if (first.event.type !== 'death.resolved' || first.event.tags.includes('execution') && !first.event.bypassedPreventions?.length) {
        executionAtDeath.set(first.id, execution);
        removed.add(execution.id);
      }
    }
    if (death || execution) for (const item of records) {
      if (item.event.type === 'life.changed' || item.event.type === 'life.announced'
        || execution && item.event.type === 'death.resolved' && item.event.tags.includes('execution') && !item.event.bypassedPreventions?.length)
        removed.add(item.id);
    }
  }
  return entries.flatMap(item => executionAtDeath.get(item.id) ?? (removed.has(item.id) ? [] : [item]));
}

/** Presentation only. Page offsets and player-visible sequence numbers stay in delivery order. */
function timeline(entries: readonly JournalEntry[], reader: JournalReader): JournalEntry[] {
  if (reader.storyteller) return [...entries].sort((a, b) => a.seq - b.seq);
  // A private receipt can reach its player before the public phase transition.
  // Move only the phase boundary, never infer the order of other private events.
  const boundary = (entry: JournalEntry) => entry.event.type === 'phase.changed'
    && (entry.event.stage === 'dawn' || entry.event.stage === 'dusk');
  const rows = [...entries];
  let first = 0;
  for (let i = 0; i < rows.length; ++i) {
    const entry = rows[i]!;
    if (entry.day !== rows[first]!.day || entry.phase !== rows[first]!.phase) first = i;
    if (i > first && boundary(entry)) {
      rows.splice(i, 1);
      rows.splice(first, 0, entry);
    }
  }
  return rows;
}
export function summarizeJournal(entries: readonly JournalEntry[], reader: JournalReader = {}, history = entries): JournalSummary[] {
  // Older implicit deliveries kept their causal ID only in the presentation.
  const correlate = (entry: JournalEntry): JournalEntry => !entry.actionId && entry.presentation
    ? { ...entry, actionId: entry.presentation.actionId } : entry;
  const source = entries;
  entries = timeline(entries, reader);
  const announcedDeaths = new Set(history.flatMap(({ audience, event, day, phase }) =>
    audience.kind === 'public' && phase === 'night' && event.type === 'life.announced' && !event.alive && event.atDawn === false ? [day + 1] : []));
  if (reader.storyteller) entries = storytellerEntries(entries, !!reader.settlement);
  entries = entries.map(correlate);
  history = history === source ? entries : timeline(history, reader).map(correlate);
  // Opening identities are sent once per seat before the first night begins.
  // Keep subsequent changes (including changes during night one) as distinct receipts.
  const openingIdentities = new Set<string>();
  if (reader.storyteller) {
    const seenSeats = new Set<number>();
    const hasGameStart = history.some(entry => entry.event.type === 'game.started');
    for (const entry of history) {
      if (entry.day > 0 || entry.event.type === 'phase.changed'
        || (entry.event.type === 'choice.made' && entry.event.choiceOperation === 'assign')
        || ((!hasGameStart || openingIdentities.size > 0) && (entry.event.type === 'action.started' || entry.event.type === 'identity.changed'))) break;
      if (!entry.actionId && entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity') {
        if (seenSeats.has(entry.event.recipientSeat)) break;
        seenSeats.add(entry.event.recipientSeat);
        openingIdentities.add(entry.id);
      }
    }
  }

  const actors = new Map<string, number>();
  const mutationActions = new Set<string>();
  const actionAbilities = new Map<string, { role: string; abilityKey: string; failed?: boolean }>();
  const recognitionActions = new Set<string>();
  const mutualRecognitionActions = new Set<string>();
  const systemActions = new Set<string>();
  const demonRecipients = new Map<string, number>();
  const bluffRecipients = new Map<string, number>();
  const redHerringSetups = new Map<string, JournalEntry>();
  for (const entry of entries) {
    if (entry.actionId && entry.event.type === 'setup.applied' && entry.event.rule === 'redHerring'
      && !redHerringSetups.has(entry.actionId)) redHerringSetups.set(entry.actionId, entry);
  }
  for (const entry of history) {
    if (!entry.actionId) continue;
    if (entry.event.type === 'action.started' && entry.event.system) systemActions.add(entry.actionId);
    if (reader.storyteller && entry.event.type === 'action.started' && ['plagueDoctorGrant', 'deferredMarionette'].includes(entry.event.abilityKey))
      mutationActions.add(entry.actionId);
    if (reader.storyteller && (entry.event.type === 'action.started' || entry.event.type === 'choice.made')
      && ['engineer', 'pithag'].includes(entry.event.type === 'action.started' ? entry.event.role : entry.event.displayRole))
      mutationActions.add(entry.actionId);
    if (entry.actorSeat !== undefined && (entry.event.type === 'action.started' || !actors.has(entry.actionId)
      && ['choice.made', 'choice.passed', 'ruling.made', 'action.resolved'].includes(entry.event.type))) actors.set(entry.actionId, entry.actorSeat);
    if ('abilityKey' in entry.event && 'role' in entry.event) {
      const current = actionAbilities.get(entry.actionId);
      const failed = current?.failed || ('outcome' in entry.event && entry.event.outcome === 'ineffective');
      actionAbilities.set(entry.actionId, { ...(current ?? { role: entry.event.role, abilityKey: entry.event.abilityKey }),
        ...(entry.event.type === 'action.started' ? { role: entry.event.role, abilityKey: entry.event.abilityKey } : {}), failed });
    }
    if (entry.event.type === 'information.received' && ['evilRecognition', 'teamRecognition', 'demonBluffs'].includes(entry.event.actualMessage.type)) {
      recognitionActions.add(entry.actionId);
      const { actualMessage, recipientSeat } = entry.event;
      if (actualMessage.type === 'teamRecognition') systemActions.add(entry.actionId);
      if (actualMessage.type === 'teamRecognition' && actualMessage.audience === 'demon')
        demonRecipients.set(entry.actionId, recipientSeat);
      if (actualMessage.type === 'demonBluffs') bluffRecipients.set(entry.actionId, recipientSeat);
      if (entry.event.actualMessage.type !== 'demonBluffs') mutualRecognitionActions.add(entry.actionId);
    }
  }

  let segment = 0;
  const demonBatches = new Map<string, string>();
  const displays = new Map<string, string>();
  const keys = entries.map(entry => {
    if (entry.audience.kind === 'public') segment++;
    if (reader.storyteller && entry.event.type === 'group-choice.resolved' && entry.event.visibility === 'sealed'
      && entry.actionId && actionAbilities.get(entry.actionId)?.abilityKey === 'caretaking')
      return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:action`;
    if (entry.event.type === 'group-choice.resolved' && (reader.storyteller || entry.event.visibility === 'public'))
      return `public-group:${entry.day}:${entry.phase}:${entry.event.groupId}`;
    if (openingIdentities.has(entry.id)) return 'opening-identities';

    if (entry.event.type === 'setup.applied' && entry.event.rule === 'redHerring') return `redHerring:${entry.id}`;

    const redHerring = entry.actionId ? redHerringSetups.get(entry.actionId) : undefined;
    if (redHerring && entry.seq < redHerring.seq && ['action.started', 'ruling.made'].includes(entry.event.type)
      && !entries.some(item => item.audience.kind === 'public' && item.seq > entry.seq && item.seq < redHerring.seq)) {
      // The opening controls belong to the prerequisite, so the completed
      // divination is anchored at the player's later choice rather than its start.
      return `redHerring:${redHerring.id}`;
    }

    if (entry.actionId && entry.audience.kind !== 'public') {
      const meta = actionAbilities.get(entry.actionId);
      const personal = reader.selfSeat !== undefined && !reader.storyteller && ownerOf(entry) === reader.selfSeat;

      // A live host has the authorized deliveries before action.started is committed.
      // Use the recipient to attach only the Demon's bluffs to this recognition.
      if (reader.storyteller && !meta && !mutualRecognitionActions.has(entry.actionId) && bluffRecipients.has(entry.actionId)) {
        const batch = demonBatches.get(`team:${segment}:${entry.day}:${entry.phase}:${bluffRecipients.get(entry.actionId)}`);
        if (batch) return batch;
      }
      if (systemActions.has(entry.actionId)) {
        // The engine delivers each side and bluffs separately. Correlate only delivered
        // receipts within the same trigger and public timeline segment.
        if (reader.storyteller && recognitionActions.has(entry.actionId)) {
          const scope = `team:${segment}:${entry.day}:${entry.phase}`;
          if (mutualRecognitionActions.has(entry.actionId)) {
            const key = `${scope}:${meta?.abilityKey}`;
            const demon = demonRecipients.get(entry.actionId);
            if (demon !== undefined) demonBatches.set(`${scope}:${demon}`, key);
            return key;
          }
          const batch = demonBatches.get(`${scope}:${bluffRecipients.get(entry.actionId)}`);
          if (batch) return batch;
        }
        return `system-information:${segment}:${entry.actionId}`;
      }

      // Group Evil Recognition & Demon Bluffs (including Lunatic false setup) cleanly per viewer perspective:
      const isRecognition = ((meta?.abilityKey === 'recognition' || meta?.abilityKey.startsWith('recognition:')) && !meta.failed) || recognitionActions.has(entry.actionId);
      if (isRecognition && (
        ['action.started', 'action.resolved', 'ruling.made'].includes(entry.event.type) ||
        (entry.event.type === 'information.received' && ['evilRecognition', 'teamRecognition', 'demonBluffs', 'alignmentPlayers'].includes(entry.event.actualMessage.type))
      )) {
        const bluffOnlyAction = recognitionActions.has(entry.actionId) && !mutualRecognitionActions.has(entry.actionId);
        if (!personal && meta?.role !== 'lunatic' && !bluffOnlyAction) {
          return `recognition:${segment}:${entry.day}:${entry.phase}`;
        }
        return personal ? `recognition:${segment}:${entry.actionId}:seat${reader.selfSeat}` : `recognition:${segment}:${entry.actionId}`;
      }

      // Group Cerenovus madness target notice & Exorcist Demon notice into the Storyteller's action summary:
      if (!personal && entry.event.type === 'information.received' && (
        (mutationActions.has(entry.actionId) && entry.event.actualMessage.type === 'identity') ||
        (meta?.abilityKey === 'madness' && entry.event.actualMessage.type === 'madness') ||
        (meta?.abilityKey === 'exorcise' && !meta.failed && entry.event.actualMessage.type === 'playerRole')
      )) {
        return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:action`;
      }

      if (!(entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity')) {
        if (reader.selfSeat === undefined || reader.storyteller) return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:action`;
        const actor = actors.get(entry.actionId);
        const scope = entry.audience.kind === 'seat' ? `seat${ownerOf(entry)}` : personal ? 'truth' : 'action';
        const audience = !personal && entry.audience.kind === 'seat' && ownerOf(entry) === (entry.actorSeat ?? actor) ? 'action' : scope;
        return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:${audience}`;
      }
    }

    if (entry.event.type === 'grimoire.display' && !entry.actionId) {
      const displayScope = `${segment}:${entry.day}:${entry.phase}:${entry.event.recipientSeat}`;
      const key = entry.event.state === 'authorized' ? entry.id : displays.get(displayScope) ?? entry.id;
      displays.set(displayScope, key);
      if (entry.event.state === 'ended') displays.delete(displayScope);
      return `grimoire:${key}`;
    }
    return undefined;
  });

  const groups = new Map<string, JournalEntry[]>();
  for (const [index, entry] of entries.entries()) {
    const key = keys[index];
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const rows: JournalSummary[] = [];
  const emitted = new Set<string>();
  const readerAt = journalReaders(history, reader);
  for (const [index, entry] of entries.entries()) {
    const reader = readerAt(entry.seq);
    const key = keys[index];
    if (key) {
      if (emitted.has(key)) continue;
      const group = groups.get(key)!;
      // A scheduler can start the envelope before the revival, change of role or
      // status that enables the first actual decision. Keep the facts in order.
      if (reader.storyteller && entry.event.type === 'action.started') {
        const firstFact = group.find(item => item.event.type !== 'action.started');
        if (firstFact && entries.some(item => item.seq > entry.seq && item.seq < firstFact.seq && item.actionId !== entry.actionId
          && ['life.changed', 'identity.changed', 'status.changed', 'effect.changed'].includes(item.event.type))) continue;
      }
      emitted.add(key);
      const effectiveReader = entry.audience.kind === 'truth' || key.startsWith('recognition:') && !key.includes(':seat')
        ? { ...reader, selfSeat: undefined }
        : reader;
      if (reader.storyteller && group.some(item => item.event.type === 'ruling.made')
        && group.every(({event}) => event.type === 'action.started' || event.type === 'action.resolved' && event.outcome === 'effective'
          || event.type === 'ruling.made' && event.rule === 'freeform' && event.abilityKey === 'decision' && event.answer === true)) continue;
      if (key.startsWith('public-group:')) {
        const choices = eventsOf(group, 'group-choice.resolved');
        const answers = choices.filter(item => item.value !== undefined);
        const complete = choices.length === reader.seatCount && new Set(choices.map(item => item.seat)).size === choices.length;
        if (choices.length > 1 && answers.length && answers.every(item => item.value === 'join' || item.value === 'decline')) {
          const seats = (value?: string) => choices.filter(item => item.value === value).map(item => item.seat).sort((a, b) => a - b);
          const joined = seats('join'), declined = seats('decline'), missing = seats();
          const parts: string[] = [];
          if (complete && missing.length > answers.length) {
            if (joined.length) parts.push(joinNames(joined, reader) + '同意加入教派');
            if (declined.length) parts.push(joinNames(declined, reader) + '拒绝加入教派');
            parts.push('其余玩家未作答');
          } else {
            if (missing.length) parts.push(joinNames(missing, reader) + '未作答');
            const majorityJoined = joined.length >= declined.length;
            const [few, most] = majorityJoined ? [declined, joined] : [joined, declined];
            if (few.length) parts.push(joinNames(few, reader) + (majorityJoined ? '拒绝加入教派' : '同意加入教派'));
            const others = !complete ? joinNames(most, reader) : parts.length ? '其余玩家' : '所有玩家';
            parts.push(others + (most.length > 1 ? '均' : '') + (majorityJoined ? '同意' : '拒绝') + (few.length ? '' : '加入教派'));
          }
          rows.push(makeRow(group, parts.join('，') + '。'));
          continue;
        }
        const parts = answers.map(item => {
          const value = groupAnswer(item.value, reader);
          return seatName(item.seat, reader) + (value ? '选择' + value : '已选择');
        });
        if (answers.length < choices.length) parts.push(`${choices.length - answers.length}人未选择`);
        rows.push(makeRow(group, parts.join('，') + '。'));
        continue;
      }
      rows.push(makeRow(group, key === 'opening-identities'
        ? GAME_COPY.journal.initialIdentitiesDealt
        : actionSummary(group, history, effectiveReader)));
    } else {
      const alreadyAnnounced = entry.event.type === 'phase.changed' && entry.event.stage === 'dawn' && announcedDeaths.has(entry.day);
      rows.push(makeRow([entry], alreadyAnnounced ? '天亮了，昨夜没有其他人死亡。'
        : isSystemEntry(entry) ? actionSummary([entry], history, reader) : compactEntry(entry, reader)));
    }
  }
  const visible = rows.filter(row => row.text.trim());
  const combined = combineAdjacentRows(reader.storyteller ? foldProtectionRows(foldActionOutcomes(visible)) : visible, readerAt, history);
  if (reader.storyteller) {
    const start = history.find(item => item.event.type === 'game.started');
    // Only opening composition changes precede the start. Keep identity choices
    // and later role changes at their actual point in the game.
    if (start && combined.some(row => row.id === start.id)) {
      const adjustments = combined.filter(row => row.entries.some(({ day, phase, event }) =>
        day === start.day && phase === start.phase && event.type === 'setup.applied'
        && (event.rule === 'outsiderDelta' || event.countDelta !== undefined)));
      if (adjustments.length) {
        for (const row of adjustments) combined.splice(combined.indexOf(row), 1);
        combined.splice(combined.findIndex(row => row.id === start.id), 0, ...adjustments);
      }
    }
    const anchor = openingIdentities.values().next().value ?? start?.id;
    const index = combined.findIndex(row => row.id === anchor);
    if (index >= 0) {
      const opening = combined[index]!.entries[0]!;
      const roles = rolesAt(history, reader, opening.seq);
      if ([...roles.values()].some(role => role.toLowerCase() === 'vortox')) {
        combined.splice(index + 1, 0, {
          id: opening.id + ':vortox', entries: [start ?? opening], categories: ['process'],
          text: '涡流在场，所有的镇民都会获得错误信息。',
        });
      }
    }
  }
  return combined;
}
