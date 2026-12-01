import { useActionDraft } from './useActionDraft';
import { TypedDecisionAction } from './TypedDecisionAction';
import { RoundOptions } from './RoundOptions';
import { useState } from 'react';
import { allowsPlayerCount } from '@ticktale/core';
import { Moon } from 'lucide-react';
import { PairInformationAction } from './PairInformationAction';
import { DirectTargetAction } from './DirectTargetAction';
import { FortuneTellerAction } from './FortuneTellerAction';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { nightActionName } from './actionNames';
import { ChoiceResultCard, DemonBluffsCard, InformationContent } from './NightInformation';
import type { Command, NightAction, RoomSnapshot } from '../model';
import type { BeginSelection } from '../selection/types';
import { Clock } from '../panels/Clock';
import type { SendCommand } from '../panels/types';

type Props = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number };
function ChoiceCard({ action, snapshot, begin, send, now }: Props) {
  const decision = action.decision;
  const choosingPlayers = decision?.type === 'choosePlayer';
  const draft = useActionDraft(action, snapshot, choosingPlayers ? action.eligiblePlayers : action.eligibleRoles, choosingPlayers ? action.targets : action.roleTargets, decision?.max);
  const Picker = choosingPlayers ? PlayerSelection : RoleSelection;
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  const [numericAnswer, setNumericAnswer] = useState('');
  const [booleanAnswer, setBooleanAnswer] = useState<boolean | undefined>();
  const reference = decision?.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const truth = reference.truth && typeof reference.truth === 'object' && !Array.isArray(reference.truth) ? reference.truth : {};
  const numericOptions = Array.from({ length: (action.roleId === 'Empath' ? 2 : snapshot.seats.length) + 1 }, (_, index) => ({ id: String(index), label: String(index) }));
  const truthPlayers = Array.isArray(truth.players) ? truth.players.flatMap(player => {
    if (!player || typeof player !== 'object' || !('seat' in player) || typeof player.seat !== 'number') return [];
    return [snapshot.seats.find(seat => seat.number === player.seat)?.id ?? String(player.seat)];
  }) : action.targets;
  const blocked = draft.blocked;
  const incompletePlayers = choosingPlayers && decision.allowedCounts && !allowsPlayerCount(decision, draft.picks.length);
  const submit = (answer: Command['answer']) => send({ type: 'answer', actionId: action.id, answer });
  if (draft.submittedPicks && (choosingPlayers || decision?.type === 'chooseRole' || decision?.type === 'bluffs')) return <section className="action-card game-stack">
    <h3>{nightActionName(action)}</h3>
    {decision?.type === 'bluffs' ? <DemonBluffsCard roleIds={draft.submittedPicks} /> :
      <ChoiceResultCard playerIds={choosingPlayers ? draft.submittedPicks : []} roleIds={choosingPlayers ? [] : draft.submittedPicks} seats={snapshot.seats} />}
    {!draft.submittedPicks.length && <p>{choosingPlayers ? '已选择不指定玩家。' : '已选择不指定角色。'}</p>}
    <p role="status">选择已提交，等待处理。</p>
  </section>;
  if (action.canAnswer === false) return <div className="game-waiting"><Moon size={24} />{action.draftNotice && <p role="status">{action.draftNotice}</p>}<p>{action.status === 'delegated' ? '行动已超时，由说书人托管选择。' : '等待对应玩家完成选择…'}</p></div>;
  return <section className="action-card game-stack">{(action.draftNotice || draft.notice) && <p role="status">{action.draftNotice || draft.notice}</p>}<h3>{nightActionName(action)}</h3><p className="ability-description">{action.canAdjust ? '该玩家醉酒或中毒，请选择本次告知的信息。' : decision?.prompt ?? action.trigger}</p>
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label="本次行动剩余" />}
    {action.status === 'delegated' && <p className="muted">行动已超时，当前由说书人托管选择。</p>}
    {decision?.type === 'recognition' ? <><InformationContent info={{ id: action.id, channel: 'setup', messageType: 'evilRecognition', sourceRoleId: action.roleId, round: snapshot.round, playerIds: [], text: '', recognition: { demonId: String((reference.demon as { seat?: number })?.seat ?? ''), minionIds: Array.isArray(reference.minions) ? reference.minions.map(player => String((player as { seat: number }).seat)) : [] } }} seats={snapshot.seats} /><button className="button button--primary" disabled={blocked} onClick={() => submit(true)}>发送信息</button></> : choosingPlayers || decision?.type === 'chooseRole' || decision?.type === 'bluffs' ? <>
      <Picker snapshot={snapshot} begin={begin} eligible={choosingPlayers ? action.eligiblePlayers : action.eligibleRoles}
        selected={draft.picks} count={decision.max} min={decision.min} allowedCounts={decision.allowedCounts} label={`选择 ${decision.max} ${choosingPlayers ? '名玩家' : '个角色'}`}
        title={decision.prompt} decisionId={action.id} disabled={blocked} onChange={draft.choose} onCancel={draft.restore} />
      {draft.hasChoice && !draft.picks.length && <p role="status">{choosingPlayers ? '已选择不指定玩家。' : '已选择不指定角色。'}</p>}
      {incompletePlayers && <p role="status">可选择 {decision.allowedCounts?.join(' 或 ')} 名玩家。</p>}
      <button className="button button--primary" data-selection-submit disabled={blocked || incompletePlayers || draft.picks.length < decision.min}
        onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id, ...(choosingPlayers ? { ids: draft.picks } : { roleIds: draft.picks }) }))}>确认选择</button>
    </> : decision?.type === 'chooseAlignment' ? <div className="button-row"><button disabled={blocked} className="button button--secondary" onClick={() => submit('good')}>善良</button><button disabled={blocked} className="button button--secondary" onClick={() => submit('evil')}>邪恶</button></div> : typeof truth.count === 'number' ? <>
      <RoundOptions label="告知数量" compact options={numericOptions} selected={numericAnswer} disabled={blocked} onChange={setNumericAnswer} />
      <ChoiceResultCard label="待发送的信息" seats={snapshot.seats} playerIds={[]} roleIds={[]} value={numericAnswer === '' ? undefined : Number(numericAnswer)} awaitingValue={numericAnswer === ''} />
      <button className="button button--primary" disabled={blocked || !numericOptions.some(option => option.id === numericAnswer)} onClick={() => draft.submit(() => submit({ ...truth, count: Number(numericAnswer) }))}>发送信息</button>
    </> : typeof truth.yes === 'boolean' ? <>
      <RoundOptions label="告知结果" compact options={[{ id: 'true', label: '是' }, { id: 'false', label: '否' }]} selected={booleanAnswer === undefined ? undefined : String(booleanAnswer)} disabled={blocked} onChange={id => setBooleanAnswer(id === 'true')} />
      <ChoiceResultCard label="待发送的信息" seats={snapshot.seats} playerIds={truthPlayers} roleIds={[]} value={booleanAnswer} awaitingValue={booleanAnswer === undefined} />
      <button className="button button--primary" disabled={blocked || booleanAnswer === undefined} onClick={() => draft.submit(() => submit({ ...truth, yes: booleanAnswer! }))}>发送信息</button>
    </> : <>
      <label className="field"><span>答复</span><textarea value={raw} onChange={event => setRaw(event.target.value)} placeholder="按上方问题填写答复" /></label>
      <button disabled={blocked || !raw.trim()} className="button button--primary" onClick={() => { try { submit(JSON.parse(raw)); setError(''); } catch { setError('请按问题所示的格式填写答复'); } }}>提交答复</button>{error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
export function ActionCard(props: Props) {
  if (props.action.stage === 'complete') return <section className="action-card game-stack">
    <p role="status">{props.action.result ?? '选择已记录。'}</p>
    <ChoiceResultCard playerIds={props.action.targets} roleIds={props.action.roleTargets} seats={props.snapshot.seats} />
  </section>;
  const decision = props.action.decision;
  if (decision && (['dreamerInformation', 'savantInformation', 'artistInformation', 'madness', 'booleanRuling'].includes(decision.type) || decision.information?.shape === 'choice')) return <SectsDecisionAction key={decision.id} {...props} />;
  if (decision?.type === 'bluffs' && decision.canAnswer && props.action.canAnswer === false && props.action.roleTargets.length === decision.max) return <section className="action-card game-stack"><h3>{nightActionName(props.action)}</h3><DemonBluffsCard roleIds={props.action.roleTargets} /><p role="status">正在发送伪装角色，请稍候…</p></section>;
  if (decision?.type === 'grimoire' && decision.grimoire) return <GrimoirePreparation key={decision.id} decision={decision} snapshot={props.snapshot} send={props.send} begin={props.begin} />;
  if (decision && ['information', 'confirmation', 'registerPlayer'].includes(decision.type)) return <TypedDecisionAction key={decision.id} {...props} />;
  if (decision?.type === 'pairInformation' || props.action.informationChoice) return <PairInformationAction key={props.action.id} {...props} />;
  if (decision?.type === 'choosePlayer' && decision.min === decision.max && decision.max === 1 && decision.kind !== 'storyteller') return <DirectTargetAction key={props.action.id} {...props} />;
  if (decision?.type === 'choosePlayer' && decision.min === 2 && decision.max === 2 && props.action.roleId === 'Fortuneteller') return <FortuneTellerAction key={props.action.id} {...props} />;
  return <ChoiceCard key={`${props.action.id}:${props.action.stage}`} {...props} />;
}
import { GrimoirePreparation } from '../panels/GrimoirePanel';
import { SectsDecisionAction } from './SectsDecisionAction';
