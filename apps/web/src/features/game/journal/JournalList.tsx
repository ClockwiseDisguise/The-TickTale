import type { JournalCategory, JournalEntry } from '@ticktale/core';
import { Disclosure } from '../../../shared/ui/Disclosure';
import type { Seat } from '../model';
import { journalPhase } from './journalRendering';
import { summarizeJournal, type JournalSummary } from './journalSummary';
import type { JournalReader } from './summaryText';
import { journalSeats } from './journalSeats';
import { GameText } from '../text/GameText';

export function JournalList({ entries, seats, reader = {}, history = entries, filter = 'all', includeEntry, selectedEntryId, onSelectEntries, showPhase = true }: {
  entries: JournalEntry[];
  seats: Seat[];
  reader?: JournalReader;
  history?: readonly JournalEntry[];
  filter?: JournalCategory | 'all';
  showPhase?: boolean;
  includeEntry?: (entry: JournalEntry) => boolean;
  selectedEntryId?: string;
  onSelectEntries?: (entries: readonly JournalEntry[]) => void;
}) {
  if (!entries.length) return <p className="empty-log">暂无记录</p>;
  const summaries = summarizeJournal(entries, {
    ...reader,
    seatCount: seats.length,
    seatNames: new Map(seats.filter(seat => seat.name).map(seat => [seat.number, seat.name!])),
    seatRoles: reader.seatRoles ?? (reader.storyteller
      ? new Map(seats.filter(seat => seat.revealedRole).map(seat => [seat.number, seat.revealedRole!])) : undefined),
  }, history);
  const groups: { id: string; day: number; phase: JournalEntry['phase']; title: string; rows: JournalSummary[] }[] = [];
  for (const row of summaries) {
    const entry = row.entries[0]!;
    let group = groups.at(-1);
    if (!group || group.day !== entry.day || group.phase !== entry.phase) {
      group = { id: row.id, day: entry.day, phase: entry.phase, title: journalPhase(entry), rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  const visible = groups.map(group => ({ ...group, rows: group.rows.filter(row =>
    (filter === 'all' || row.categories.includes(filter)) && (!includeEntry || row.entries.some(includeEntry))) })).filter(group => group.rows.length > 0);
  return <div className="journal-view">
    {!visible.length ? <p className="empty-log">{includeEntry ? '暂无符合条件的记录' : '此分类暂无记录'}</p> : visible.map(group => {
      const timeline = <div key={group.id} className="game-timeline">{group.rows.map(row =>
        <article key={row.id} className={`journal-row${row.entries.some(item => item.id === selectedEntryId) ? ' journal-row--selected' : ''}`}>
          <span className="timeline-dot" aria-hidden="true" />
          <div className="journal-row-content">
            <p className="journal-summary"><GameText text={row.text} seats={seats} /></p>
            {onSelectEntries && journalSeats(row.entries).length > 0 && <button type="button" className="journal-locate" aria-label={`在圆桌上查看：${row.text}`}
              aria-pressed={row.entries.some(item => item.id === selectedEntryId)} onClick={() => onSelectEntries(row.entries)}>查看相关座位</button>}
          </div>
        </article>
      )}</div>;
      if (!showPhase) return timeline;
      return <Disclosure key={group.id} title={group.title} headingLevel={4} headingClassName="journal-phase" className="journal-phase-group" defaultOpen count={group.rows.length}
        revealKey={group.rows.some(row => row.entries.some(entry => entry.id === selectedEntryId)) ? selectedEntryId : undefined}>
        {timeline}
      </Disclosure>;
    })}
  </div>;
}
