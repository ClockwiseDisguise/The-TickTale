import { tableInformationCause } from '../../table-extras/information';
import type { JournalCategory, JournalEntry, JournalEvent } from '@ticktale/core';
import { journalRoleName } from '../journalRendering';
import { compactEntry, seatName, seatShowsRole, selfProtection, subject, type JournalReader } from '../summaryText';

export interface JournalSummary {
  id: string;
  entries: JournalEntry[];
  text: string;
  categories: JournalCategory[];
}

export type EventOf<T extends JournalEvent['type']> = Extract<JournalEvent, { type: T }>;

export function selectedMessageTargets(
  choices: readonly EventOf<'choice.made'>[],
  message: EventOf<'information.received'>['actualMessage'],
): boolean {
  const chosenSeats = choices.flatMap(choice => 'seats' in choice.selection ? choice.selection.seats : []);
  if (!chosenSeats.length) return false;
  const targets = 'players' in message ? message.players.map(player => player.seat) : 'player' in message ? [message.player.seat] : [];
  return targets.length > 0 && [...targets].sort((a, b) => a - b).join(',') === [...chosenSeats].sort((a, b) => a - b).join(',');
}

export function eventOf<T extends JournalEvent['type']>(entries: readonly JournalEntry[], type: T): EventOf<T> | undefined {
  return entries.find(entry => entry.event.type === type)?.event as EventOf<T> | undefined;
}

export function eventsOf<T extends JournalEvent['type']>(entries: readonly JournalEntry[], type: T): EventOf<T>[] {
  return entries.flatMap(entry => entry.event.type === type ? [entry.event as EventOf<T>] : []);
}

export function actionActor(entries: readonly JournalEntry[], history: readonly JournalEntry[] = entries): number | undefined {
  const actionId = entries.find(entry => entry.actionId)?.actionId;
  const context = actionId ? history.filter(entry => entry.actionId === actionId) : entries;
  return context.find(entry => entry.event.type === 'action.started')?.actorSeat
    ?? context.find(entry => entry.actorSeat !== undefined && ['choice.made', 'choice.passed', 'ruling.made', 'action.resolved'].includes(entry.event.type))?.actorSeat
    ?? entries.find(entry => entry.actorSeat !== undefined)?.actorSeat;
}

export function compactReceipt(entry: JournalEntry, reader: JournalReader, actorSeat: number | undefined): string {
  return compactEntry(entry.event.type === 'information.received' && actorSeat !== undefined && entry.event.recipientSeat !== actorSeat
    ? { ...entry, event: { ...entry.event, displayRole: undefined } } : entry, reader);
}

export function isSystemEntry(entry: JournalEntry): boolean {
  return entry.event.type === 'action.started' && entry.event.system === true
    || 'role' in entry.event && entry.event.role === 'system-evil-information';
}

export function historicalMalady(entries: readonly JournalEntry[], seat: number | undefined, seq: number): string | undefined {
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

export function actorSubjectWithSource(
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
export function informationActor(entry: JournalEntry & { event: EventOf<'information.received'> }, sameOwner: boolean,
  start: EventOf<'action.started'> | undefined, result: EventOf<'action.resolved'> | undefined,
  history: readonly JournalEntry[], reader: JournalReader) {
  const { recipientSeat, displayRole } = entry.event;
  const actor = actorSubjectWithSource(recipientSeat, displayRole, start, reader, sameOwner);
  if (!sameOwner || !reader.storyteller || reader.selfSeat === recipientSeat || entry.event.channel !== 'ability') return actor;
  const state = tableInformationCause(result?.reason) ?? historicalMalady(history, recipientSeat, entry.seq)
    ?? (result?.outcome === 'ineffective' && result.reason !== 'vortox' && !actor.simulated ? '本次能力失效' : undefined);
  if (!state) return actor;
  const who = actor.who + state + '，';
  return { ...actor, who, roleOverride: who };
}

export function impairmentCauseText(
  start: EventOf<'action.started'> | undefined,
  result: EventOf<'action.resolved'> | undefined,
  malady: string | undefined,
): string {
  if (start?.mode === 'simulated' || result?.reason === 'simulated') return '因属于模拟行动';
  if (malady) return `因当时${malady}`;
  if (result?.reason === 'impaired') return '因醉酒或中毒';
  return '因能力失效';
}

export function protectionNames(death: EventOf<'death.resolved'>, reader: JournalReader) {
  if (death.tags.includes('demon-ability') && death.preventedBy?.length === 1
    && ['summoner', 'pithag'].includes(death.preventedBy[0]!.role)) return '说书人按造魔规则';
  return death.preventedBy?.map(p => {
    if (p.seat === null) return '说书人的' + journalRoleName(p.role);
    if (p.role === 'princess' && seatShowsRole(reader, p.seat, 'cannibal'))
      return seatName(p.seat, reader) + '继承的公主能力';
    return subject(p.seat, p.role, reader);
  }).join('、');
}

export function deathOutcomeClause(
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

export function ownerOf(entry: JournalEntry): number | undefined {
  const event = entry.event;
  if (event.type === 'information.received' || event.type === 'grimoire.display') return event.recipientSeat;
  if (event.type === 'choice.made' || event.type === 'choice.passed') return event.chooserSeat;
  return entry.actorSeat;
}

export function makeRow(entries: JournalEntry[], text: string): JournalSummary {
  return { id: entries[0]!.id, entries, text, categories: [...new Set(entries.map(entry => entry.category))] };
}
