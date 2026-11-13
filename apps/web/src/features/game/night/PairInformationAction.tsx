import { Moon, Send } from 'lucide-react';
import { roleById } from '../catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { remoteWriteBlocked } from '../model';
import type { BeginSelection } from '../StaticPanels';
import type { SendCommand } from '../ActionCard';
import { visibleSeatRole } from '../StaticPanels';
import { CharacterToken, PlayerToken } from './InformationTokens';

export function PairInformationAction({ action, snapshot, host, begin, send }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; begin: BeginSelection; send: SendCommand; }) {
  const blocked = remoteWriteBlocked(snapshot) || snapshot.paused || action.canAnswer === false;
  const choice = action.informationChoice;
  const role = roleById(action.roleId);
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const choose = (slot: 0 | 1 | 2) => {
    if (!choice || blocked || choice.noneSelected) return;
    begin({
      kind: slot === 2 ? 'roles' : 'players', count: 1,
      eligible: slot === 2 ? choice.eligibleRoles : choice.eligiblePlayers[slot],
      title: slot === 2 ? `选择告知${role?.name}的角色` : `选择第${slot === 0 ? '一' : '二'}名玩家`,
      complete: ids => { send({ type: 'selectInformation', actionId: action.id, key: slot === 2 ? 'role' : slot === 0 ? 'player1' : 'player2', id: ids[0] }); },
    });
  };
  return <section className="action-card pair-information-action">
    {action.draftNotice && <p role="status">{action.draftNotice}</p>}
    {(host || snapshot.myRole?.roleId !== action.roleId) && <div className="section-heading"><h3>{role?.name}{host && ` · ${actor ? `${actor.number}号 · ` : ''}${actor?.name ?? '玩家'}`}</h3></div>}
    {host && action.stage === 'decision' ? <>
      <p className="ability-description">{role?.text}</p>
      {action.canAdjust && <p className="game-callout">该玩家醉酒或中毒，请按其认知角色选择本次告知的信息。</p>}
      {choice ? <>
        <div className="information-tokens" aria-label={`${role?.name}信息选择`}>
          {([0, 1] as const).map(index => {
            const seat = snapshot.seats.find(item => item.id === choice.players[index]);
            const label = `选择第${index === 0 ? '一' : '二'}名玩家`;
            return <div className="information-slot" key={index}>
              <button className="information-choice" aria-label={seat ? `${label}，当前：${seat.number}号 ${seat.name}` : label} onClick={() => choose(index)} disabled={blocked || choice.noneSelected || !choice.eligiblePlayers[index].length}>
                <PlayerToken seat={seat} role={seat ? visibleSeatRole(snapshot, seat) : undefined} /><span>{seat ? `${seat.number}号 · ${seat.name}` : `第${index === 0 ? '一' : '二'}名玩家`}</span>
              </button>
              {seat && <button className="information-clear" disabled={blocked} aria-label={`清除第${index === 0 ? '一' : '二'}名玩家`} onClick={() => send({ type: 'selectInformation', actionId: action.id, key: index === 0 ? 'player1' : 'player2', id: '' })}>清除</button>}
            </div>;
          })}
          <div className="information-slot">
            <button className="information-choice" aria-label={choice.roleId ? `选择角色，当前：${roleById(choice.roleId)?.name}` : '选择角色'} onClick={() => choose(2)} disabled={blocked || choice.noneSelected || !choice.eligibleRoles.length}>
              <CharacterToken roleId={choice.roleId} /><span>{roleById(choice.roleId ?? undefined)?.name ?? (action.roleId === 'Librarian' ? '外来者角色' : action.roleId === 'Investigator' ? '爪牙角色' : '镇民角色')}</span>
            </button>
            {choice.roleId && <button className="information-clear" disabled={blocked} aria-label="清除角色" onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'role', id: '' })}>清除</button>}
          </div>
        </div>
        {choice.allowNone && <button className="button button--secondary night-empty-option" disabled={blocked} aria-pressed={!!choice.noneSelected} onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'none', yes: !choice.noneSelected })}>{action.roleId === 'Librarian' ? '没有外来者在场' : action.roleId === 'Investigator' ? '没有爪牙在场' : '没有镇民在场'}</button>}
        <button className="button button--primary button--wide" disabled={!choice.ready || blocked} onClick={() => send({ type: 'resolve', actionId: action.id }, '信息已发送')}><Send size={16} />发送信息</button>
      </> : <p role="status" className="muted">正在等待可选范围…</p>}
    </> : <div className="game-waiting"><Moon size={24} /><p>等待说书人发送信息…</p></div>}
  </section>;
}
