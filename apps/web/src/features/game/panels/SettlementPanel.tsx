import { Trophy } from 'lucide-react';
import { JournalList } from '../journal/JournalList';
import type { RoomSnapshot } from '../model';
import type { AskConfirm, SendCommand } from './types';

export function SettlementPanel({ snapshot, leave }: { snapshot: RoomSnapshot; send: SendCommand; confirm: AskConfirm; leave(): void }) {
  return <div className="game-panel-body game-stack"><div className={`settlement-heading settlement-heading--${snapshot.winner}`}><Trophy size={44} strokeWidth={1} /><h2>{snapshot.winner === 'good' ? '善良' : '邪恶'}阵营获胜</h2><p>{snapshot.winnerReason}</p></div><div className="settlement-stats"><span>剧本<strong>{snapshot.script?.name}</strong></span><span>回合<strong>{snapshot.round} 夜</strong></span></div><p className="muted">真实角色已在座位圆环揭示。日志按服务器授权显示。</p><button className="button button--secondary" onClick={leave}>返回大厅</button><section className="game-section"><h3>关键事件</h3><JournalList entries={snapshot.journal.filter(entry => entry.audience.kind === 'public')} seats={snapshot.seats} /></section></div>;
}
