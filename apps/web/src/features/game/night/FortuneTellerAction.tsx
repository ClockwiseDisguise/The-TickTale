import { useEffect, useState } from 'react';
import { Check, Moon, Target } from 'lucide-react';
import type { SendCommand } from '../ActionCard';
import { roleById } from '../catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { Clock } from '../StaticPanels';
import type { BeginSelection } from '../StaticPanels';
import { AnswerAction } from './AnswerAction';
import { PlayerToken } from './InformationTokens';

export function FortuneTellerAction(props: { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; demo?: boolean; now: number }) {
  const { action, snapshot, begin, send, host, now } = props;
  const [players, setPlayers] = useState(action.targets);
  useEffect(() => { setPlayers(action.targets); }, [action.id]);
  if (action.setup || action.stage !== 'choose') return <AnswerAction {...props} />;
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const delegated = action.status === 'delegated';
  const canChoose = host ? delegated : !delegated && snapshot.viewer === 'player' && snapshot.selfSeatId === action.actorId;
  const needsRoleContext = host || ![snapshot.myRole?.roleId, snapshot.myRole?.abilityRoleId].includes(action.roleId);
  const labels = players.map(id => { const seat = snapshot.seats.find(item => item.id === id); return `${seat?.number}号 ${seat?.name}`; });
  const ready = players.length === 2 && new Set(players).size === 2 && players.every(id => action.eligiblePlayers.includes(id));
  return <section className={`action-card fortune-teller-action${delegated ? ' action-card--delegated' : ''}`}>
    {needsRoleContext && <><div className="section-heading"><h3>占卜师{host ? ` · ${actor?.name}` : ''}</h3></div><p className="ability-description">{roleById(action.roleId)?.text}</p></>}
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} label="本次行动剩余" />}
    {canChoose ? <div className="game-stack">
      {delegated && <p className="muted">行动已超时，当前由说书人托管选择。</p>}
      <button className="selection-slot" disabled={snapshot.paused} onClick={() => begin({ kind: 'players', count: 2, eligible: action.eligiblePlayers, title: '选择 2 名玩家', complete: setPlayers })}><Target size={22} /><span><strong>{players.length ? labels.join('、') : '选择 2 名玩家'}</strong><small>在左侧座位圆环中选择 · {players.length}/2</small></span></button>
      {players.length > 0 && <div className="information-tokens" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>{players.map(id => {
        const seat = snapshot.seats.find(item => item.id === id);
        return <div className="information-slot" key={id}><PlayerToken seat={seat} /><span>{seat?.number}号 · {seat?.name}</span></div>;
      })}</div>}
      <button className="button button--primary button--wide" disabled={!ready || snapshot.paused} onClick={() => send({ type: 'submitAction', actionId: action.id, ids: players, roleIds: [] })}><Check size={16} />确认选择</button>
    </div> : <div className="game-waiting"><Moon size={24} /><p>{delegated ? '行动已超时，由说书人托管选择。' : `等待${actor?.name ?? '占卜师玩家'}选择两名玩家…`}</p></div>}
  </section>;
}
