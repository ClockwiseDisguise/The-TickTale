import { Send } from 'lucide-react';
import { roleById } from '../catalog';
import type { NightAction, RoomSnapshot } from '../model';
import type { BeginSelection } from '../StaticPanels';
import type { SendCommand } from '../ActionCard';
import { visibleSeatRole } from '../StaticPanels';
import { CharacterToken, PlayerToken, ValueToken } from './InformationTokens';
import { InformationDelivery } from './InformationDelivery';

export function AnswerAction({ action, snapshot, host, begin, send, demo }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; begin: BeginSelection; send: SendCommand; demo?: boolean }) {
  const choice = action.answerChoice;
  const role = roleById(action.roleId);
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const selectedSeat = snapshot.seats.find(seat => seat.id === choice?.selectedId);
  const selectedRole = choice?.kind === 'role' && choice.selectedId !== 'none' ? choice.selectedId : null;
  const choose = () => {
    if (!choice || snapshot.paused) return;
    const selectingPlayer = choice.kind === 'player';
    begin({ kind: selectingPlayer ? 'players' : 'roles', count: 1, eligible: choice.options.filter(option => option.enabled && option.id !== 'none').map(option => option.id), title: selectingPlayer ? '选择占卜师干扰项玩家' : '选择告知玩家的角色', complete: ids => { send({ type: 'selectAnswer', actionId: action.id, id: ids[0] }); } });
  };
  return <section className="action-card answer-action">
    {(host || snapshot.myRole?.roleId !== action.roleId) && <div className="section-heading"><h3>{role?.name}{action.setup ? ' · 干扰项设置' : host ? ` · ${actor?.name ?? '玩家'}` : ''}</h3></div>}
    {host && action.stage === 'decision' ? <>
      <p className="ability-description">{action.setup ? '为占卜师选择一名干扰项玩家。设置完成后进入占卜师行动，后续夜晚沿用此设置。' : role?.text}</p>
      {action.roleId === 'Fortuneteller' && !action.setup && <p className="choice-summary">玩家选择：{action.targets.map(id => { const seat = snapshot.seats.find(item => item.id === id); return `${seat?.number}号 ${seat?.name}`; }).join('、')}</p>}
      {choice ? <>
        {choice.kind === 'number' || choice.kind === 'boolean' ? <div className="information-tokens answer-options" role="group" aria-label="选择发送的答案" style={{ gridTemplateColumns: `repeat(${choice.options.length}, minmax(0, 1fr))` }}>
          {choice.options.map(option => <button key={option.id} className="information-choice answer-option" aria-label={option.label} aria-pressed={choice.selectedId === option.id} disabled={snapshot.paused || !option.enabled} onClick={() => send({ type: 'selectAnswer', actionId: action.id, id: option.id })}><ValueToken value={choice.kind === 'number' ? Number(option.id) : option.id === 'yes'} /></button>)}
        </div> : <div className="information-tokens information-tokens--single"><div className="information-slot">
          <button className="information-choice" aria-label={choice.kind === 'player' ? '选择干扰项玩家' : '选择告知玩家的角色'} disabled={snapshot.paused || !choice.options.some(option => option.enabled && option.id !== 'none')} onClick={choose}>
            {choice.kind === 'player' ? <PlayerToken seat={selectedSeat} role={selectedSeat ? visibleSeatRole(snapshot, selectedSeat) : undefined} /> : <CharacterToken roleId={selectedRole} />}
            <span>{choice.kind === 'player' ? selectedSeat ? `${selectedSeat.number}号 · ${selectedSeat.name}` : '干扰项玩家' : roleById(selectedRole ?? undefined)?.name ?? '选择角色'}</span>
          </button>
          {choice.selectedId && <button className="information-clear" aria-label="清除答案" disabled={snapshot.paused} onClick={() => send({ type: 'selectAnswer', actionId: action.id, id: '' })}>清除</button>}
        </div></div>}
        {choice.options.some(option => option.id === 'none') && <button className="button button--secondary night-empty-option" disabled={snapshot.paused || !choice.options.find(option => option.id === 'none')?.enabled} aria-pressed={choice.selectedId === 'none'} onClick={() => send({ type: 'selectAnswer', actionId: action.id, id: 'none' })}>无人死于处决</button>}
        <button className="button button--primary button--wide" disabled={!choice.ready || snapshot.paused} onClick={() => send({ type: 'resolve', actionId: action.id }, action.setup ? '干扰项已设置' : '信息已发送')}><Send size={16} />{action.setup ? '确认干扰项' : '发送信息'}</button>
      </> : <p role="status" className="muted">正在等待可选范围…</p>}
    </> : <InformationDelivery action={action} snapshot={snapshot} host={host} demo={demo} send={send} />}
  </section>;
}
