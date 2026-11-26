import { playerName } from '../text/playerName';
import { useActionDraft } from './useActionDraft';
import { ChoiceResultCard } from './NightInformation';
import { Check, Moon } from 'lucide-react';
import type { SendCommand } from '../panels/types';
import { roleById } from '../../../shared/roles/catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import type { BeginSelection } from '../selection/types';
import { PlayerSelection } from '../selection/SelectionChoices';

export function DirectTargetAction({ action, snapshot, begin, send, host, now }: { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number }) {
  const draft = useActionDraft(action, snapshot, action.eligiblePlayers, action.targets, 1);
  const actor = snapshot.seats.find(item => item.id === action.actorId);
  const role = roleById(action.roleId);
  const canChoose = action.stage === 'choose' && action.canAnswer !== false && (!host || action.canAnswer === true || action.status === 'delegated');
  return <section className="action-card direct-target-action">
    {(host || snapshot.myRole?.roleId !== role?.id) && <div className="section-heading"><h3>{role?.name}{host ? ` · ${actor ? playerName(actor.number, actor.name) : '玩家'}` : ''}</h3></div>}
    {(host || snapshot.myRole?.roleId !== role?.id) && <p className="ability-description">{role?.text}</p>}
    {action.trigger && <p className="muted">{action.trigger}</p>}
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label="本次行动剩余" />}
    {draft.notice && <p role="status">{draft.notice}</p>}
    {draft.submittedPicks ? <><ChoiceResultCard playerIds={draft.submittedPicks} roleIds={[]} seats={snapshot.seats} /><p role="status">选择已提交，等待处理。</p></> : canChoose ? <>
      {action.status === 'delegated' && <p className="muted">行动已超时，当前由说书人托管选择。</p>}
      <div className="information-tokens information-tokens--single"><div className="information-slot">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={action.eligiblePlayers} selected={draft.picks} label="选择一名玩家" title={`为${role?.name}选择一名玩家`} decisionId={action.id} disabled={draft.blocked} onChange={draft.choose} onCancel={draft.restore} />
      </div></div>
      <button className="button button--primary button--wide" data-selection-submit disabled={draft.blocked || draft.picks.length !== 1} onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id, ids: draft.picks, roleIds: [] }, '选择已提交'))}><Check size={16} />提交选择</button>
    </> : <div className="game-waiting"><Moon size={24} /><p>{action.status === 'delegated' ? '行动已超时，由说书人托管选择。' : action.stage === 'choose' ? `等待${actor?.name ?? '玩家'}选择一名玩家…` : '选择已记录。'}</p></div>}
  </section>;
}
