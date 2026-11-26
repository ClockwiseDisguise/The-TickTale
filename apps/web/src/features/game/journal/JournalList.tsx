import type { JournalCategory, JournalEntry } from '@ticktale/core';
import type { ReactNode } from 'react';
import { Disclosure } from '../../../shared/ui/Disclosure';
import type { Seat } from '../model';
import { journalPhase } from './journalRendering';
import { summarizeJournal, type JournalSummary } from './journalSummary';
import type { JournalReader } from './summaryText';
import { journalSeats } from './journalSeats';
import { GameText } from '../text/GameText';

type NightHistoryRow = { id: string; round?: number; content: ReactNode };

export function JournalList({ entries, seats, reader = {}, history = entries, filter = 'all', includeEntry, selectedEntryId, onSelectEntries, nightHistory = [], textByEntryId }: {
  entries: JournalEntry[];
  seats: Seat[];
  reader?: JournalReader;
  history?: readonly JournalEntry[];
  filter?: JournalCategory | 'all';
  includeEntry?: (entry: JournalEntry) => boolean;
  selectedEntryId?: string;
  onSelectEntries?: (entries: readonly JournalEntry[]) => void;
  nightHistory?: readonly NightHistoryRow[];
  textByEntryId?: ReadonlyMap<string, string>;
}) {
  if (!entries.length && !nightHistory.length) return <p className="empty-log">暂无记录</p>;
  const summaries = summarizeJournal(entries, { ...reader, seatNames: new Map(seats.filter(seat => seat.name).map(seat => [seat.number, seat.name!])) }, history);
  type Group = { day: number; phase: JournalEntry['phase']; title: string; rows: JournalSummary[]; supplemental: NightHistoryRow[] };
  const groups = new Map<string, Group>();
  function groupFor(day: number, phase: JournalEntry['phase'], title: string): Group {
    const id = `${day}:${phase}`;
    const existing = groups.get(id);
    if (existing) return existing;
    const group: Group = { day, phase, title, rows: [], supplemental: [] };
    groups.set(id, group);
    return group;
  }
  for (const row of summaries) {
    const entry = row.entries[0]!;
    groupFor(entry.day, entry.phase, journalPhase(entry)).rows.push(row);
  }
  if (filter === 'all' && !includeEntry) {
    for (const row of nightHistory) {
      const group = row.round === undefined
        ? groupFor(Infinity, 'night', '时间未记录')
        : groupFor(row.round - 1, 'night', `第 ${row.round} 夜`);
      group.supplemental.push(row);
    }
  }
  const visible = [...groups.entries()].map(([id, group]) => ({ id, ...group, rows: group.rows.filter(row =>
    (filter === 'all' || row.categories.includes(filter)) && (!includeEntry || row.entries.some(includeEntry))) }))
    .filter(group => group.rows.length > 0 || group.supplemental.length > 0);
  if (nightHistory.length) visible.sort((a, b) => a.day - b.day || Number(a.phase === 'night') - Number(b.phase === 'night'));
  return <div className="journal-view">
    {!visible.length ? <p className="empty-log">{includeEntry ? '暂无符合条件的记录' : '此分类暂无记录'}</p> : visible.map(group =>
      <Disclosure key={group.id} title={group.title} headingLevel={4} headingClassName="journal-phase" className="journal-phase-group" defaultOpen count={group.rows.length + group.supplemental.length}
        revealKey={group.rows.some(row => row.entries.some(entry => entry.id === selectedEntryId)) ? selectedEntryId : undefined}>
      <div className="game-timeline">{group.rows.map(row =>
        <article key={row.id} className={`journal-row${row.entries.some(item => item.id === selectedEntryId) ? ' journal-row--selected' : ''}`}>
          <span className="timeline-dot" aria-hidden="true" />
          <div className="journal-row-content">
            <p className="journal-summary"><GameText text={textByEntryId?.get(row.id) ?? row.text} /></p>
            {onSelectEntries && journalSeats(row.entries).length > 0 && <button type="button" className="journal-locate" aria-label={`在圆桌上查看：${row.text}`}
              aria-pressed={row.entries.some(item => item.id === selectedEntryId)} onClick={() => onSelectEntries(row.entries)}>查看相关座位</button>}
          </div>
        </article>
      )}
      {group.supplemental.map(row => <article key={row.id} className="journal-row">
        <span className="timeline-dot" aria-hidden="true" />
        <div className="journal-row-content">{row.content}</div>
      </article>)}
      </div></Disclosure>)}
  </div>;
}
