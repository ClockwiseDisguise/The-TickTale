import { journalEventSchema, type JournalEvent, type StorytellerQuestion } from '@ticktale/core';
import type { StorytellerContextSnapshot } from './context.js';

export interface PromptHistoryEntry {
  readonly seq: number;
  readonly day: number;
  readonly phase: 'night' | 'day';
  readonly actorSeat?: number;
  readonly actionId?: string;
  readonly delivery: 'public' | 'private' | 'pending' | 'truth';
  readonly interpretation?: 'unverified-player-claim';
  readonly event: JournalEvent;
}
interface DaySummary {
  fromDay: number; throughDay: number; firstSeq: number; lastSeq: number; eventCount: number;
  counts: Record<string, number>;
}
export interface PromptHistory {
  readonly coverage: { readonly firstSeq: number | null; readonly lastSeq: number | null;
    readonly firstDay: number | null; readonly lastDay: number | null; readonly totalEvents: number;
    readonly includedEvents: number; readonly omittedEvents: number; readonly truncated: boolean };
  readonly days: readonly DaySummary[];
  readonly entries: readonly PromptHistoryEntry[];
}

/** No model call: deterministic event selection plus daily event-count coverage. */
export function buildPromptHistory(snapshot: StorytellerContextSnapshot, question: StorytellerQuestion,
  maxChars = 12_000): PromptHistory {
  if (!Number.isSafeInteger(maxChars) || maxChars < 1000) throw new RangeError('historyMaxChars must be at least 1000');
  const released = new Set(snapshot.releasedJournalSeqs);
  const entries: PromptHistoryEntry[] = snapshot.journal.map(entry => ({ seq: entry.seq, day: entry.day, phase: entry.phase,
    ...(entry.actorSeat === undefined ? {} : { actorSeat: entry.actorSeat }),
    ...(entry.actionId ? { actionId: entry.actionId } : {}),
    delivery: entry.audience.kind === 'truth' ? 'truth' : !released.has(entry.seq) ? 'pending'
      : entry.audience.kind === 'public' ? 'public' : 'private',
    ...(entry.event.type === 'public.claim' ? { interpretation: 'unverified-player-claim' as const } : {}),
    event: journalEventSchema.parse(entry.event),
  }));
  const days: DaySummary[] = [];
  for (const entry of entries) {
    let summary = days.at(-1);
    if (!summary || summary.throughDay !== entry.day) {
      summary = { fromDay: entry.day, throughDay: entry.day, firstSeq: entry.seq, lastSeq: entry.seq, eventCount: 0, counts: {} };
      days.push(summary);
    }
    summary.lastSeq = entry.seq; summary.eventCount += 1;
    summary.counts[entry.event.type] = (summary.counts[entry.event.type] ?? 0) + 1;
  }
  // Merge old daily summaries until they consume at most one third of the history budget.
  const daySizes = days.map(day => JSON.stringify(day).length);
  let daysChars = 2 + daySizes.reduce((sum, length) => sum + length, 0) + Math.max(0, days.length - 1);
  let mergedDays = 0;
  while (days.length - mergedDays > 1 && daysChars > maxChars / 3) {
    const first = days[mergedDays]!; const second = days[mergedDays + 1]!;
    daysChars -= daySizes[mergedDays]! + daySizes[mergedDays + 1]! + 1;
    second.fromDay = first.fromDay; second.firstSeq = first.firstSeq; second.eventCount += first.eventCount;
    for (const [key, count] of Object.entries(first.counts)) second.counts[key] = (second.counts[key] ?? 0) + count;
    daySizes[mergedDays + 1] = JSON.stringify(second).length;
    daysChars += daySizes[mergedDays + 1]!;
    mergedDays++;
  }
  days.splice(0, mergedDays);
  const seats = relatedSeats(question);
  const direct = new Set(entries.filter(entry => related(entry, seats, question)));
  const actions = new Set([...direct].flatMap(entry => entry.actionId ? [entry.actionId] : []));
  // Serialize each event once, rather than the entire selected history for each candidate.
  const ranked = entries.map(entry => ({ entry, chars: JSON.stringify(entry).length,
    priority: (entry.actionId && entry.actionId === question.registrationQuery?.actionId ? 1000 : 0)
      + (direct.has(entry) ? 100 : 0) + (entry.actionId && actions.has(entry.actionId) ? 50 : 0)
      + (entry.day === snapshot.day && (entry.delivery === 'public' || entry.delivery === 'pending') ? 20 : 0),
  })).sort((a, b) => b.priority - a.priority || b.entry.seq - a.entry.seq);
  const selected: PromptHistoryEntry[] = [];
  const coverage = (included: number): PromptHistory['coverage'] => ({
    firstSeq: entries[0]?.seq ?? null, lastSeq: entries.at(-1)?.seq ?? null,
    firstDay: entries[0]?.day ?? null, lastDay: entries.at(-1)?.day ?? null,
    totalEvents: entries.length, includedEvents: included,
    omittedEvents: entries.length - included, truncated: included < entries.length });
  // The skeleton includes both array brackets. Coverage is small but must be sized exactly:
  // included/omitted digit widths and the final true→false transition affect the hard bound.
  const skeletonChars = JSON.stringify({ coverage: null, days, entries: [] }).length - 4;
  const lengthWith = (included: number, eventChars: number) => skeletonChars
    + JSON.stringify(coverage(included)).length + eventChars + Math.max(0, included - 1);
  let selectedChars = 0;
  for (const { entry, chars } of ranked) {
    if (lengthWith(selected.length + 1, selectedChars + chars) <= maxChars) {
      selected.push(entry);
      selectedChars += chars;
    }
  }
  selected.sort((a, b) => a.seq - b.seq);
  // Even a single unusually diverse day must fit; event coverage remains explicit.
  if (lengthWith(selected.length, selectedChars) > maxChars) days.splice(0);
  return { coverage: coverage(selected.length), days, entries: selected };
}

export function relatedSeats(question: StorytellerQuestion): Set<number> {
  const seats = new Set<number>();
  if (question.actorSeat !== undefined) seats.add(question.actorSeat);
  if (question.type === 'registerPlayer') seats.add(question.player.seat);
  if (question.type === 'freeform' && question.form?.type === 'information') question.form.targets.forEach(seat => seats.add(seat));
  // Registration provenance is optional for compatibility with older questions.
  const source = question.registrationQuery;
  if (source?.askerSeat !== undefined && source.askerSeat !== null) seats.add(source.askerSeat);
  if (source?.targetSeat !== undefined) seats.add(source.targetSeat);
  return seats;
}
function related(entry: PromptHistoryEntry, seats: ReadonlySet<number>, question: StorytellerQuestion): boolean {
  const event = entry.event;
  if (entry.actorSeat !== undefined && seats.has(entry.actorSeat)) return true;
  for (const key of ['seat', 'recipientSeat', 'targetSeat', 'ownerSeat', 'askerSeat', 'chooserSeat'] as const) {
    if (key in event && seats.has((event as unknown as Record<string, number>)[key]!)) return true;
  }
  if ((event.type === 'nomination.made' || event.type === 'vote.settled')
    && (seats.has(event.nominator) || seats.has(event.nominee))) return true;
  if (event.type === 'vote.cast' && (seats.has(event.nominee) || event.casts.some(cast => seats.has(cast.voter)))) return true;
  if (event.type === 'declaration.resolved' && (seats.has(event.actor) || seats.has(event.target))) return true;
  if (event.type === 'public.claim' && (event.claim.type === 'slayer' || event.claim.type === 'moonchild') && seats.has(event.claim.target)) return true;
  return 'role' in event && event.role === question.roleId;
}
