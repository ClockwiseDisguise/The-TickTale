import { useState } from 'react';
import type { JournalCategory } from '@ticktale/core';
import { isStoryteller, type RoomSnapshot } from '../model';
import { JournalList } from './JournalList';
import { JOURNAL_CATEGORIES, JOURNAL_CATEGORY_NAMES } from './journalRendering';

export function LogsPanel({ snapshot }: { snapshot: RoomSnapshot }) {
  const [filter, setFilter] = useState<JournalCategory | 'all'>('all');
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const fullTruth = isStoryteller(snapshot) || snapshot.phase === 'finished' || snapshot.journal.some(entry => entry.audience.kind === 'truth');
  return <div className="game-panel-body logs-panel">
    <div className="log-filters" role="group" aria-label="日志分类">
      <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>全部</button>
      {JOURNAL_CATEGORIES.map(category => <button type="button" key={category} aria-pressed={filter === category} className={filter === category ? 'is-active' : ''} onClick={() => setFilter(category)}>{JOURNAL_CATEGORY_NAMES[category]}</button>)}
    </div>
    <JournalList entries={snapshot.journal} seats={snapshot.seats} filter={filter} reader={fullTruth ? { storyteller: true } : { storyteller: false, selfSeat }} />
  </div>;
}
