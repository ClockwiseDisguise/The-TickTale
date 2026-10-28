import { Send } from 'lucide-react';
import type { SendCommand } from '../ActionCard';
import type { NightAction, RoomSnapshot } from '../model';
import { visibleSeatRole } from '../StaticPanels';
import { nightActionName } from './actionNames';
import { PlayerToken } from './InformationTokens';

export function RecognitionAction({ action, snapshot, host, send }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; send: SendCommand }) {
  if (!host) return null;
  const information = action.recognition;
  const label = (id: string) => { const seat = snapshot.seats.find(item => item.id === id); return seat ? `${seat.number}号 · ${seat.name}` : '玩家'; };
  return <section className="action-card recognition-action"><div className="section-heading"><h3>{nightActionName(action)}</h3></div>
    {information ? <>
      <p className="muted">发送给：{information.recipientIds.map(label).join('、')}</p>
      <div className="information-tokens recognition-players" style={{ gridTemplateColumns: `repeat(${Math.min(3, information.playerIds.length) || 1}, minmax(0, 1fr))` }}>{information.playerIds.map(id => {
        const seat = snapshot.seats.find(item => item.id === id);
        return <div className="information-slot" key={id}><PlayerToken seat={seat} role={seat ? visibleSeatRole(snapshot, seat) : undefined} /><span>{label(id)}</span></div>;
      })}</div>
      <p className="information-result">{information.text}</p>
      <button className="button button--primary button--wide" disabled={snapshot.paused || action.stage !== 'decision'} onClick={() => send({ type: 'resolve', actionId: action.id }, '信息已发送')}><Send size={16} />发送信息</button>
    </> : <p role="status" className="muted">正在等待互认信息…</p>}
  </section>;
}
