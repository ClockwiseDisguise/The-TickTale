import { isStoryteller, type RoomSnapshot } from '../model';
import { JournalList } from './JournalList';
import { journalRoster } from './journalGroups';

export function LogsPanel({ snapshot, onLoadEarlier }: { snapshot: RoomSnapshot; onLoadEarlier?: () => void }) {
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const fullTruth = isStoryteller(snapshot) || snapshot.phase === 'finished' || snapshot.viewer === 'spectator' && snapshot.journal.some(entry => entry.audience.kind === 'truth');
  return <div className="game-panel-body game-stack">
    {snapshot.journalStatus?.hasEarlier && <button className="button button--ghost" disabled={snapshot.journalStatus.loading} onClick={onLoadEarlier}>{snapshot.journalStatus.loading ? '正在加载历史…' : '加载更早记录'}</button>}
    {snapshot.journalStatus?.error && <p role="alert">历史加载失败：{snapshot.journalStatus.error}</p>}
    <JournalList entries={snapshot.journal} seats={journalRoster(snapshot)} reader={fullTruth ? { storyteller: true } : { storyteller: false, selfSeat }} />
  </div>;
}
