import type { JournalEntry } from '@ticktale/core';
import type { Faction, Seat } from '../model';
import { journalPhase } from './journalRendering';
import { tableHistory } from '../table-extras/history';
import { summarizeJournal, type JournalSummary } from './journalSummary';
import type { JournalReader } from './summaryText';

export interface JournalGroup {
  id: string;
  day: number;
  phase: JournalEntry['phase'];
  title: string;
  rows: (JournalSummary & { factions: ReadonlyMap<number, Faction> })[];
}

type JournalSeat = Pick<Seat, 'number' | 'name' | 'revealedRole' | 'revealedFaction'>;

function journalFactions(seats: readonly JournalSeat[], history: readonly JournalEntry[]) {
  const final = new Map(seats.flatMap(seat => seat.revealedFaction ? [[seat.number, seat.revealedFaction] as const] : []));
  // Work backwards from revealed seats only. A role's usual team can differ from its player's alignment.
  const changes = history.flatMap(({ seq, event }) => event.type === 'alignment.changed' && final.has(event.seat)
    ? [{ seq, seat: event.seat, before: event.before }] : []).sort((a, b) => b.seq - a.seq);
  let factions = final;
  const snapshots = changes.map(({ seq, seat, before }) => {
    factions = new Map(factions).set(seat, before);
    return { seq, factions };
  });
  return (seq: number) => snapshots.findLast(change => change.seq > seq)?.factions ?? final;
}

export function journalGroups(entries: readonly JournalEntry[], seats: readonly JournalSeat[],
  reader: JournalReader, history = entries): JournalGroup[] {
  const seatNames = new Map(reader.seatNames);
  for (const seat of seats) if (seat.name?.trim()) seatNames.set(seat.number, seat.name);
  const summaries = summarizeJournal(entries, {
    ...reader,
    seatCount: seats.length,
    seatNames,
    seatRoles: reader.seatRoles ?? (reader.storyteller
      ? new Map(seats.filter(seat => seat.revealedRole).map(seat => [seat.number, seat.revealedRole!])) : undefined),
  }, history);
  const groups: JournalGroup[] = [];
  const table = tableHistory(reader.storyteller ? history : history.filter(entry => entry.audience.kind === 'public'));
  const factionsAt = reader.storyteller ? journalFactions(seats, history) : () => new Map<number, Faction>();
  for (const row of summaries) {
    const entry = row.entries[0]!;
    let group = groups.at(-1);
    if (!group || group.day !== entry.day || group.phase !== entry.phase) {
      group = { id: row.id, day: entry.day, phase: entry.phase, title: journalPhase(entry), rows: [] };
      groups.push(group);
    }
    group.rows.push({ ...row, factions: table.colors(entry.seq, factionsAt(entry.seq), !!reader.storyteller) });
  }
  return groups;
}
