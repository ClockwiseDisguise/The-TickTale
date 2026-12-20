import type { JournalEntry } from '@ticktale/core';
import type { Seat } from '../model';
import { journalPhase } from './journalRendering';
import { summarizeJournal, type JournalSummary } from './journalSummary';
import type { JournalReader } from './summaryText';

export interface JournalGroup {
  id: string;
  day: number;
  phase: JournalEntry['phase'];
  title: string;
  rows: JournalSummary[];
}

export function journalGroups(entries: readonly JournalEntry[], seats: readonly Pick<Seat, 'number' | 'name' | 'revealedRole'>[],
  reader: JournalReader, history = entries): JournalGroup[] {
  const summaries = summarizeJournal(entries, {
    ...reader,
    seatCount: seats.length,
    seatNames: new Map(seats.filter(seat => seat.name).map(seat => [seat.number, seat.name!])),
    seatRoles: reader.seatRoles ?? (reader.storyteller
      ? new Map(seats.filter(seat => seat.revealedRole).map(seat => [seat.number, seat.revealedRole!])) : undefined),
  }, history);
  const groups: JournalGroup[] = [];
  for (const row of summaries) {
    const entry = row.entries[0]!;
    let group = groups.at(-1);
    if (!group || group.day !== entry.day || group.phase !== entry.phase) {
      group = { id: row.id, day: entry.day, phase: entry.phase, title: journalPhase(entry), rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}
