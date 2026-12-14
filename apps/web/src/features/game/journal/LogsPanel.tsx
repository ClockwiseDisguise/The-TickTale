import { useState } from 'react';
import type { JournalCategory } from '@ticktale/core';
import { phoneViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { isStoryteller, type RoomSnapshot } from '../model';
import { JournalList } from './JournalList';

type Filter = JournalCategory | 'all';
const filters: Record<Filter, string> = {
  all: '全部', process: '对局进程', publicAction: '公开行动', ability: '角色行动', state: '状态变化', ruling: '说书裁定',
};

export function LogsPanel({ snapshot, onLoadEarlier }: { snapshot: RoomSnapshot; onLoadEarlier?: () => void }) {
  const phone = useViewportMatch(phoneViewportQuery);
  const [filter, setFilter] = useState<Filter>('all');
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const fullTruth = isStoryteller(snapshot) || snapshot.phase === 'finished' || snapshot.journal.some(entry => entry.audience.kind === 'truth');
  return <div className="game-panel-body">
    {phone && <div className="logs-heading">
      <h2>全局日志</h2>
      <select aria-label="筛选日志" value={filter} onChange={event => setFilter(event.target.value as Filter)}>
        {Object.entries(filters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>}
    {snapshot.journalStatus?.hasEarlier && <button className="button button--ghost" disabled={snapshot.journalStatus.loading} onClick={onLoadEarlier}>{snapshot.journalStatus.loading ? '正在加载历史…' : '加载更早记录'}</button>}
    {snapshot.journalStatus?.error && <p role="alert">历史加载失败：{snapshot.journalStatus.error}</p>}
    <JournalList filter={phone ? filter : 'all'} entries={snapshot.journal} seats={snapshot.seats} reader={fullTruth ? { storyteller: true } : { storyteller: false, selfSeat }} />
  </div>;
}
