import { playerName } from '../text/playerName';
import { Moon, Send } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { ChoiceResultCard, InformationCard } from './NightInformation';
import { useActionSubmission } from './useActionDraft';
import type { BeginSelection } from '../selection/types';
import type { SendCommand } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';

export function PairInformationAction({ action, snapshot, host, begin, send }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; begin: BeginSelection; send: SendCommand; }) {
  const submission = useActionSubmission(action, snapshot);
  const blocked = submission.blocked || snapshot.paused;
  const choice = action.informationChoice;
  const role = roleById(action.roleId);
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const noneLabel = action.roleId === 'Librarian' ? '没有外来者在场' : action.roleId === 'Investigator' ? '没有爪牙在场' : '没有镇民在场';
  if (host && choice && submission.submitted) return <section className="action-card pair-information-action">
    <h3>{role?.name}{actor && ` · ${playerName(actor.number, actor.name)}`}</h3>
    {choice.noneSelected ? <InformationCard label="已提交信息" description={noneLabel} /> :
      <ChoiceResultCard playerIds={choice.players.filter((id): id is string => id !== null)} roleIds={choice.roleId ? [choice.roleId] : []} seats={snapshot.seats} label="已提交信息" />}
    <p role="status">信息已提交，等待处理。</p>
  </section>;
  return <section className="action-card pair-information-action">
    {action.draftNotice && <p role="status">{action.draftNotice}</p>}
    {(host || snapshot.myRole?.roleId !== action.roleId) && <div className="section-heading"><h3>{role?.name}{host && ` · ${actor ? playerName(actor.number, actor.name) : '玩家'}`}</h3></div>}
    {host && action.stage === 'decision' ? <>
      <p className="ability-description">{role?.text}</p>
      {action.canAdjust && <p className="game-callout">该玩家醉酒或中毒，请按其认知角色选择本次告知的信息。</p>}
      {choice ? <>
        <div className="information-tokens" aria-label={`${role?.name}信息选择`}>
          <div className="information-slot information-slot--pair">
            <PlayerSelection snapshot={snapshot} begin={begin} count={2} eligible={choice.eligiblePairs.flat()} allowedGroups={choice.eligiblePairs}
              selected={choice.players.filter((id): id is string => id !== null)} label="选择 2 名玩家" decisionId={action.id} disabled={blocked || choice.noneSelected}
              onChange={ids => send({ type: 'selectInformation', actionId: action.id, key: 'players', ids })} />
            {choice.players.some(Boolean) && <button className="information-clear" disabled={blocked} aria-label="清除玩家选择" onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'players', ids: [] })}>清除</button>}
          </div>
          <div className="information-slot">
            <RoleSelection snapshot={snapshot} begin={begin} eligible={choice.eligibleRoles} selected={choice.roleId ? [choice.roleId] : []} label={choice.roleId ? `选择角色，当前：${roleById(choice.roleId)?.name}` : '选择角色'} title={`选择告知${role?.name}的角色`} decisionId={action.id} disabled={blocked || choice.noneSelected} onChange={ids => send({ type: 'selectInformation', actionId: action.id, key: 'role', id: ids[0] })} />
            {choice.roleId && <button className="information-clear" disabled={blocked} aria-label="清除角色" onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'role', id: '' })}>清除</button>}
          </div>
        </div>
        {choice.allowNone && <button className="button button--secondary night-empty-option" disabled={blocked} aria-pressed={!!choice.noneSelected} onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'none', yes: !choice.noneSelected })}>{noneLabel}</button>}
        <button className="button button--primary button--wide" data-selection-submit disabled={!choice.ready || blocked} onClick={() => submission.submit(() => send({ type: 'resolve', actionId: action.id }, '信息已发送'))}><Send size={16} />发送信息</button>
      </> : <p role="status" className="muted">正在等待可选范围…</p>}
    </> : <div className="game-waiting"><Moon size={24} /><p>等待说书人发送信息…</p></div>}
  </section>;
}
