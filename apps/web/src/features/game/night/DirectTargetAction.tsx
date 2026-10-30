import { useEffect, useState } from 'react';
import { Check, Moon } from 'lucide-react';
import type { SendCommand } from '../ActionCard';
import { roleById } from '../catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { remoteWriteBlocked } from '../model';
import { Clock, visibleSeatRole } from '../StaticPanels';
import type { BeginSelection } from '../StaticPanels';
import { PlayerToken } from './InformationTokens';

export function DirectTargetAction({ action, snapshot, begin, send, host, demo, now }: { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; demo?: boolean; now: number }) {
  const [targetId, setTargetId] = useState(action.targets[0]);
  const [demoChoosing, setDemoChoosing] = useState(false);
  // Preserve the local choice when a fresh host DTO arrives for the same action.
  useEffect(() => { setTargetId(action.targets[0]); setDemoChoosing(false); }, [action.id]);
  const actor = snapshot.seats.find(item => item.id === action.actorId);
  const target = snapshot.seats.find(item => item.id === targetId);
  const role = roleById(action.roleId);
  const canChoose = action.stage === 'choose' && action.canAnswer !== false && (!host || action.canAnswer === true || action.status === 'delegated' || demoChoosing);
  return <section className="action-card direct-target-action">
    {(host || snapshot.myRole?.roleId !== role?.id) && <div className="section-heading"><h3>{role?.name}{host ? ` · ${snapshot.remote && actor ? `${actor.number}号 · ` : ''}${actor?.name}` : ''}</h3></div>}
    {(host || snapshot.myRole?.roleId !== role?.id) && <p className="ability-description">{role?.text}</p>}
    {snapshot.remote && action.trigger && <p className="muted">{action.trigger}</p>}
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused && !snapshot.remote} label="本次行动剩余" />}
    {canChoose ? <>
      <div className="information-tokens information-tokens--single"><div className="information-slot">
        <button className="information-choice" aria-label="选择一名玩家" disabled={snapshot.paused} onClick={() => begin({ kind: 'players', count: 1, eligible: action.eligiblePlayers, title: `为${role?.name}选择一名玩家`, complete: ids => setTargetId(ids[0]) })}>
          <PlayerToken seat={target} role={target ? visibleSeatRole(snapshot, target) : undefined} /><span>{target ? `${target.number}号 · ${target.name}` : '选择一名玩家'}</span>
        </button>
        {targetId && <button className="information-clear" disabled={snapshot.paused} onClick={() => setTargetId(undefined)}>清除</button>}
      </div></div>
      <button className="button button--primary button--wide" disabled={snapshot.paused || remoteWriteBlocked(snapshot) || !targetId || !action.eligiblePlayers.includes(targetId)} onClick={() => send({ type: 'submitAction', actionId: action.id, ids: [targetId!], roleIds: [] }, '选择已提交')}><Check size={16} />提交选择</button>
    </> : <div className="game-waiting"><Moon size={24} /><p>{action.stage === 'choose' ? `等待${actor?.name ?? '玩家'}选择一名玩家…` : '选择已记录。'}</p>{host && demo && action.stage === 'choose' && <button className="button button--ghost demo-control" disabled={snapshot.paused} onClick={() => setDemoChoosing(true)}>演示：代玩家选择</button>}</div>}
  </section>;
}
