import { useActionDraft } from './useActionDraft';
import { ChoiceResultCard } from './NightInformation';
import { Check, Moon } from 'lucide-react';
import type { SendCommand } from '../panels/types';
import { roleById } from '../../../shared/roles/catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import type { BeginSelection } from '../selection/types';
import { PlayerSelection } from '../selection/SelectionChoices';

export function FortuneTellerAction(props: { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number }) {
  const { action, snapshot, begin, send, host, now } = props;
  const draft = useActionDraft(action, snapshot, action.eligiblePlayers, action.targets, 2);
  const players = draft.picks;
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const delegated = action.status === 'delegated';
  const canChoose = action.canAnswer === true;
  const needsRoleContext = host || ![snapshot.myRole?.roleId, snapshot.myRole?.abilityRoleId].includes(action.roleId);
  return <section className={`action-card fortune-teller-action${delegated ? ' action-card--delegated' : ''}`}>
    {needsRoleContext && <><div className="section-heading"><h3>占卜师{host ? ` · ${actor?.name}` : ''}</h3></div><p className="ability-description">{roleById(action.roleId)?.text}</p></>}
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label="本次行动剩余" />}
    {draft.notice && <p role="status">{draft.notice}</p>}
    {draft.submittedPicks ? <><ChoiceResultCard playerIds={draft.submittedPicks} roleIds={[]} seats={snapshot.seats} /><p role="status">选择已提交，等待处理。</p></> : canChoose ? <div className="game-stack">
      {delegated && <p className="muted">行动已超时，当前由说书人托管选择。</p>}
      <PlayerSelection snapshot={snapshot} begin={begin} eligible={action.eligiblePlayers} selected={players} count={2} label="选择 2 名玩家" decisionId={action.id} disabled={draft.blocked} onChange={draft.choose} onCancel={draft.restore} />
      <button className="button button--primary button--wide" data-selection-submit disabled={draft.blocked || players.length !== 2} onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id, ids: players, roleIds: [] }))}><Check size={16} />确认选择</button>
    </div> : <div className="game-waiting"><Moon size={24} /><p>{delegated ? '行动已超时，由说书人托管选择。' : `等待${actor?.name ?? '占卜师玩家'}选择两名玩家…`}</p></div>}
  </section>;
}
