import { Fragment } from 'react';
import type { JournalCategory, JournalEntry } from '@ticktale/core';
import type { Seat } from '../model';
import { journalPhase } from './journalRendering';
import { summarizeJournal } from './journalSummary';
import type { JournalReader } from './summaryText';
import { journalSeats } from './journalSeats';
import { GameText } from '../text/GameText';

export function JournalList({ entries, reader = {}, history = entries, filter = 'all', includeEntry, selectedEntryId, onSelectEntries }: {
  entries: JournalEntry[];
  seats: Seat[];
  reader?: JournalReader;
  history?: readonly JournalEntry[];
  filter?: JournalCategory | 'all';
  includeEntry?: (entry: JournalEntry) => boolean;
  selectedEntryId?: string;
  onSelectEntries?: (entries: readonly JournalEntry[]) => void;
}) {
  if (!entries.length) return <p className="empty-log">暂无记录</p>;
  const visible = summarizeJournal(entries, reader, history).filter(row =>
    (filter === 'all' || row.categories.includes(filter)) && (!includeEntry || row.entries.some(includeEntry)));
  return <div className="journal-view">
    {!visible.length ? <p className="empty-log">{includeEntry ? '暂无符合条件的记录' : '此分类暂无记录'}</p> : <div className="game-timeline">{visible.map((row, index) => {
      const entry = row.entries[0]!;
      const previous = visible[index - 1]?.entries[0];
      const phaseChanged = !previous || previous.day !== entry.day || previous.phase !== entry.phase;
      return <Fragment key={row.id}>
        {phaseChanged && <h4 className="journal-phase">{journalPhase(entry)}</h4>}
        <article className={`journal-row${row.entries.some(item => item.id === selectedEntryId) ? ' journal-row--selected' : ''}`}>
          <span className="timeline-dot" aria-hidden="true" />
          <div className="journal-row-content">
            <p className="journal-summary"><GameText text={row.text} /></p>
            {onSelectEntries && journalSeats(row.entries).length > 0 && <button type="button" className="journal-locate" aria-label={`在圆桌上查看：${row.text}`}
              aria-pressed={row.entries.some(item => item.id === selectedEntryId)} onClick={() => onSelectEntries(row.entries)}>查看相关座位</button>}
          </div>
        </article>
      </Fragment>;
    })}</div>}
  </div>;
}
