import { useState } from 'react';
import { isStoryteller, type RoomSnapshot } from '../model';
import { JournalList } from './JournalList';
import { JOURNAL_CATEGORIES, JOURNAL_CATEGORY_NAMES } from './journalRendering';

export function LogsPanel({ snapshot }: { snapshot: RoomSnapshot }) {
  const [filter, setFilter] = useState('all');
  return <div className="game-panel-body"><p className="muted">{snapshot.phase === 'finished' ? '对局已结束，按服务器授权展示完整历史。' : isStoryteller(snapshot) ? '包含公开事件、所有能力细节及状态变化。' : '仅显示服务器授权的公开事件与私人记录。'}</p><div className="log-filters"><button className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>全部</button>{JOURNAL_CATEGORIES.map(category => <button key={category} className={filter === category ? 'is-active' : ''} onClick={() => setFilter(category)}>{JOURNAL_CATEGORY_NAMES[category]}</button>)}</div><JournalList entries={snapshot.journal.filter(entry => filter === 'all' || entry.category === filter)} seats={snapshot.seats} /></div>;
}
