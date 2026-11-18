import { Fragment, useState } from 'react';
import type { JournalCategory, JournalEntry } from '@ticktale/core';
import type { Seat } from '../model';
import { JOURNAL_CATEGORY_NAMES, JOURNAL_EVENT_NAMES, journalAudience, journalPhase, renderJournalEntry } from './journalRendering';
import { summarizeJournal } from './journalSummary';
import type { JournalReader } from './summaryText';
import { journalSeats } from './journalSeats';

export function JournalList({ entries, seats, reader = {}, history = entries, filter = 'all', includeEntry, selectedEntryId, onSelectEntries }: {
  entries: JournalEntry[];
  seats: Seat[];
  reader?: JournalReader;
  history?: readonly JournalEntry[];
  filter?: JournalCategory | 'all';
  includeEntry?: (entry: JournalEntry) => boolean;
  selectedEntryId?: string;
  onSelectEntries?: (entries: readonly JournalEntry[]) => void;
}) {
  const [full, setFull] = useState(false);
  if (!entries.length) return <p className="empty-log">暂无记录</p>;
  const name = (number: number) => {
    const seat = seats.find(seat => seat.number === number);
    return `${number}号${seat?.name ? ` ${seat.name}` : ''}`;
  };
  const summaries = summarizeJournal(entries, reader, history).filter(row =>
    (filter === 'all' || row.categories.includes(filter)) && (!includeEntry || row.entries.some(includeEntry)));
  const visible = full
    ? entries.filter(entry => (filter === 'all' || entry.category === filter) && (!includeEntry || includeEntry(entry)))
      .map(entry => ({ id: entry.id, entries: [entry], text: renderJournalEntry(entry, name) }))
    : summaries;
  const details = (entry: JournalEntry) => <div className="journal-fact" key={entry.id}>
    <span className="log-meta"><b>{JOURNAL_EVENT_NAMES[entry.event.type]}</b><span>{JOURNAL_CATEGORY_NAMES[entry.category]}</span><span>{journalAudience(entry)}</span>{entry.actionId && <span>行动 {entry.actionId}</span>}</span>
    <p>{renderJournalEntry(entry, name)}</p>
  </div>;
  return <div className="journal-view">
    <label className="journal-full-toggle"><input type="checkbox" checked={full} onChange={event => setFull(event.target.checked)} />完整记录</label>
    {!visible.length ? <p className="empty-log">{includeEntry ? '暂无符合条件的记录' : '此分类暂无记录'}</p> : <div className="game-timeline">{visible.map((row, index) => {
      const entry = row.entries[0]!;
      const previous = visible[index - 1]?.entries[0];
      const phaseChanged = !previous || previous.day !== entry.day || previous.phase !== entry.phase;
      return <Fragment key={row.id}>
        {phaseChanged && <h4 className="journal-phase">{journalPhase(entry)}</h4>}
        <article className={`journal-row${row.entries.some(item => item.id === selectedEntryId) ? ' journal-row--selected' : ''}`}>
          <span className="timeline-dot" aria-hidden="true" />
          <div className="journal-row-content">
            {full ? details(entry) : <>
              <p className="journal-summary">{row.text}</p>
              <details className="journal-details"><summary>查看明细{row.entries.length > 1 ? `（${row.entries.length}）` : ''}</summary>{row.entries.map(details)}</details>
            </>}
            {onSelectEntries && journalSeats(row.entries).length > 0 && <button type="button" className="journal-locate" aria-label={`在圆桌上查看：${row.text}`}
              aria-pressed={row.entries.some(item => item.id === selectedEntryId)} onClick={() => onSelectEntries(row.entries)}>查看相关座位</button>}
          </div>
        </article>
      </Fragment>;
    })}</div>}
  </div>;
}
