import type { JournalEntry } from '@ticktale/core';
import type { Seat } from '../model';
import { JOURNAL_CATEGORY_NAMES, JOURNAL_EVENT_NAMES, journalAudience, journalPhase, renderJournalEntry } from './journalRendering';

export function JournalList({ entries, seats }: { entries: JournalEntry[]; seats: Seat[] }) {
  if (!entries.length) return <p className="empty-log">暂无记录</p>;
  const name = (number: number) => `${number}号${seats.find(seat => seat.number === number)?.name ? ` ${seats.find(seat => seat.number === number)!.name}` : ''}`;
  return <ol className="game-timeline">{entries.map(entry => <li key={entry.id}><span className="timeline-dot" /><div><span className="log-meta"><b>{JOURNAL_EVENT_NAMES[entry.event.type]}</b><span>{journalPhase(entry)}</span><span>{JOURNAL_CATEGORY_NAMES[entry.category]}</span><span>{journalAudience(entry)}</span>{entry.actionId && <span>行动 {entry.actionId}</span>}</span><p>{renderJournalEntry(entry, name)}</p></div></li>)}</ol>;
}
