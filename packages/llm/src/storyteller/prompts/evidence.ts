import { journalEventSchema, type StorytellerContextSnapshot, type StorytellerQuestion } from '@ticktale/core';
import { relatedSeats, type PromptHistoryEntry } from './history.js';

export type PromptPublicStatement = NonNullable<StorytellerContextSnapshot['publicStatements']>[number]
  & { readonly interpretation: 'unverified-player-claim' };

export interface PromptStatements {
  readonly coverage: { readonly total: number; readonly included: number; readonly omitted: number };
  readonly entries: readonly PromptPublicStatement[];
}

export interface EvidenceCoverage {
  readonly total: number;
  readonly included: number;
  readonly omitted: number;
}

/** Select public speech without inferring truth from what a player says. */
export function buildPublicStatements(snapshot: StorytellerContextSnapshot, question: StorytellerQuestion): PromptStatements {
  const statements = snapshot.publicStatements ?? [];
  const seats = relatedSeats(question);
  const ranked = [...statements].sort((a, b) => Number(seats.has(b.seat ?? -1)) - Number(seats.has(a.seat ?? -1)) || b.seq - a.seq);
  const entries: PromptPublicStatement[] = [];
  let chars = 0;
  for (const statement of ranked) {
    const row = projectPublicStatement(statement);
    const size = JSON.stringify(row).length;
    if (chars + size > 6000) continue;
    entries.push(row);
    chars += size;
  }
  entries.sort((a, b) => a.seq - b.seq);
  return { coverage: { total: statements.length, included: entries.length, omitted: statements.length - entries.length }, entries };
}

export function projectPublicStatement(statement: NonNullable<StorytellerContextSnapshot['publicStatements']>[number]): PromptPublicStatement {
  return { seq: statement.seq, journalSeq: statement.journalSeq, day: statement.day, phase: statement.phase,
    seat: statement.seat, speaker: statement.speaker, body: statement.body, interpretation: 'unverified-player-claim' };
}

/** Keep concrete older outcomes outside the clipped detailed history. */
export function buildPastOutcomes(snapshot: StorytellerContextSnapshot, question: StorytellerQuestion): {
  readonly entries: readonly PromptHistoryEntry[]; readonly coverage: EvidenceCoverage;
} {
  const seats = relatedSeats(question);
  const released = new Set(snapshot.releasedJournalSeqs);
  const rows: PromptHistoryEntry[] = [];
  let chars = 0;
  const candidates = snapshot.journal.filter(entry => {
    const event = entry.event;
    return (event.type === 'information.received' && seats.has(event.recipientSeat))
      || (event.type === 'registration.resolved' && (seats.has(event.seat) || seats.has(event.askerSeat ?? -1)))
      || event.type === 'vote.settled' || event.type === 'execution.resolved' || event.type === 'life.announced';
  }).sort((a, b) => Number(b.event.type === 'information.received' || b.event.type === 'registration.resolved')
    - Number(a.event.type === 'information.received' || a.event.type === 'registration.resolved') || b.seq - a.seq);
  for (const entry of candidates) {
    const row: PromptHistoryEntry = { seq: entry.seq, day: entry.day, phase: entry.phase,
      ...(entry.actorSeat === undefined ? {} : {actorSeat: entry.actorSeat}),
      ...(entry.actionId === undefined ? {} : {actionId: entry.actionId}),
      delivery: entry.audience.kind === 'truth' ? 'truth' : !released.has(entry.seq) ? 'pending'
        : entry.audience.kind === 'public' ? 'public' : 'private', event: journalEventSchema.parse(entry.event) };
    const size = JSON.stringify(row).length;
    if (chars + size > 6000) continue;
    rows.push(row);
    chars += size;
  }
  return { entries: rows.sort((a, b) => a.seq - b.seq),
    coverage: {total: candidates.length, included: rows.length, omitted: candidates.length - rows.length} };
}

/** Each fact retains its journal source; public claims remain in the claim sections. */
export function buildPublicFacts(snapshot: StorytellerContextSnapshot): {
  readonly entries: readonly string[]; readonly coverage: EvidenceCoverage;
} {
  const released = new Set(snapshot.releasedJournalSeqs);
  const rows: string[] = [];
  let chars = 0;
  const candidates = snapshot.journal.filter(entry => entry.audience.kind === 'public'
    && released.has(entry.seq) && entry.event.type !== 'public.claim');
  for (const entry of [...candidates].reverse()) {
    const row = JSON.stringify({seq: entry.seq, day: entry.day, phase: entry.phase, event: journalEventSchema.parse(entry.event)});
    if (chars + row.length > 4000) continue;
    rows.push(row);
    chars += row.length;
  }
  return { entries: rows.reverse(), coverage: {total: candidates.length, included: rows.length, omitted: candidates.length - rows.length} };
}
