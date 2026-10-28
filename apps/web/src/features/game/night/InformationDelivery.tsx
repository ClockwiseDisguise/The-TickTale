import { Check, Moon } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../ActionCard';

export function InformationDelivery({ action, snapshot, host, demo, send }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; demo?: boolean; send: SendCommand }) {
  if (action.stage === 'information') return <div className="game-stack">
    <p><Check size={18} />{host ? '信息已发送，等待玩家确认。' : '信息已送达，可在下方「收到的信息」中查看。'}</p>
    {host && demo && <button className="button button--ghost demo-control" disabled={snapshot.paused} onClick={() => send({ type: 'ack', actionId: action.id })}>演示：模拟玩家确认</button>}
    {!host && <button className="button button--primary" disabled={snapshot.paused} onClick={() => send({ type: 'ack', actionId: action.id })}>知道了</button>}
  </div>;
  return <div className="game-waiting"><Moon size={24} /><p>等待说书人发送信息…</p>{demo && <button className="button button--ghost demo-control" disabled={snapshot.paused} onClick={() => send({ type: 'demoResolve', actionId: action.id })}>演示：模拟说书人回复</button>}</div>;
}
