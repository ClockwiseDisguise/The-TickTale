import { useCallback, useEffect, useState } from 'react';
import { Check, Trophy } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { JournalList } from '../journal/JournalList';
import type { RoomSnapshot } from '../model';
import type { AskConfirm, SendCommand } from './types';

export function SettlementNotice({ storageKey, snapshot, active, onViewSettlement }: {
  storageKey: string; snapshot: RoomSnapshot; active: boolean; onViewSettlement(): void;
}) {
  const [seen, setSeen] = useState(() => {
    try { return sessionStorage.getItem(storageKey) === '1'; } catch { return false; }
  });
  const acknowledge = useCallback(() => {
    setSeen(true);
    try { sessionStorage.setItem(storageKey, '1'); } catch { /* The current view still remembers. */ }
    onViewSettlement();
  }, [storageKey, onViewSettlement]);

  useEffect(() => {
    if (!active || seen) return;
    const timer = setTimeout(acknowledge, 30000);
    return () => clearTimeout(timer);
  }, [active, seen, acknowledge]);

  if (!active || seen) return null;
  const faction = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.revealedFaction;
  return <Modal title="故事落幕" dismissible={false} onClose={() => undefined}
    footer={<button className="button button--primary" onClick={acknowledge}>查看结算<Check size={16} /></button>}>
    <div className={`game-result game-result--${snapshot.winner}`}>
      <Trophy size={52} strokeWidth={1} /><h2>{snapshot.winner === 'good' ? '善良' : '邪恶'}阵营获胜！</h2>
      <p>{snapshot.winnerReason}</p>
      {snapshot.selfSeatId && <p>你的阵营：{faction === 'good' ? '善良' : '邪恶'} · {faction === snapshot.winner ? '获胜' : '落败'}</p>}
    </div>
  </Modal>;
}

export function SettlementPanel({ snapshot, leave }: { snapshot: RoomSnapshot; send: SendCommand; confirm: AskConfirm; leave(): void }) {
  return <div className="game-panel-body game-stack"><div className={`settlement-heading settlement-heading--${snapshot.winner}`}><Trophy size={44} strokeWidth={1} /><h2>{snapshot.winner === 'good' ? '善良' : '邪恶'}阵营获胜</h2><p>{snapshot.winnerReason}</p></div><div className="settlement-stats"><span>剧本<strong>{snapshot.script?.name}</strong></span><span>回合<strong>{snapshot.round} 夜</strong></span></div><p className="muted">真实角色已在座位圆环揭示。日志按服务器授权显示。</p><button className="button button--secondary" onClick={leave}>返回大厅</button><section className="game-section"><h3>关键事件</h3><JournalList entries={snapshot.journal.filter(entry => entry.audience.kind === 'public')} seats={snapshot.seats} /></section></div>;
}
