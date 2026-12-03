import { useActionSubmission } from './useActionDraft';
import { TypedDecisionAction } from './TypedDecisionAction';
import { RoundOptions } from './RoundOptions';
import { useState } from 'react';
import { PairInformationAction } from './PairInformationAction';
import { DirectTargetAction } from './DirectTargetAction';
import { FortuneTellerAction } from './FortuneTellerAction';
import { nightActionName } from './actionNames';
import { ChoiceResultCard, DemonBluffsCard, InformationContent } from './NightInformation';
import type { Command, NightAction, RoomSnapshot } from '../model';
import type { BeginSelection } from '../selection/types';
import { ActionFrame } from './ActionFrame';
import { SelectionAction } from './SelectionAction';
import type { SendCommand } from '../panels/types';

type Props = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number };
function ChoiceCard({ action, snapshot, send, now }: Props) {
  const decision = action.decision;
  const submission = useActionSubmission(action, snapshot);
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
  const blocked = submission.blocked;
  const submit = (answer: Command['answer']) => submission.submit(() => send({ type: 'answer', actionId: action.id, answer }));
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted}>
    {decision?.type === 'recognition' ? <><InformationContent info={{ id: action.id, channel: 'setup', messageType: 'evilRecognition', sourceRoleId: action.roleId, round: snapshot.round, playerIds: [], text: '', recognition: { demonId: String((reference.demon as { seat?: number })?.seat ?? ''), minionIds: Array.isArray(reference.minions) ? reference.minions.map(player => String((player as { seat: number }).seat)) : [] } }} seats={snapshot.seats} /><button className="button button--primary" disabled={blocked} onClick={() => submit(true)}>发送信息</button></> : decision?.type === 'chooseAlignment' ? <div className="button-row"><button disabled={blocked} className="button button--secondary" onClick={() => submit('good')}>善良</button><button disabled={blocked} className="button button--secondary" onClick={() => submit('evil')}>邪恶</button></div> : typeof truth.count === 'number' ? <>
      <RoundOptions label="告知数量" compact options={numericOptions} selected={numericAnswer} disabled={blocked} onChange={setNumericAnswer} />
      <ChoiceResultCard label="待发送的信息" seats={snapshot.seats} playerIds={[]} roleIds={[]} value={numericAnswer === '' ? undefined : Number(numericAnswer)} awaitingValue={numericAnswer === ''} />
      <button className="button button--primary" disabled={blocked || !numericOptions.some(option => option.id === numericAnswer)} onClick={() => submit({ ...truth, count: Number(numericAnswer) })}>发送信息</button>
    </> : typeof truth.yes === 'boolean' ? <>
      <RoundOptions label="告知结果" compact options={[{ id: 'true', label: '是' }, { id: 'false', label: '否' }]} selected={booleanAnswer === undefined ? undefined : String(booleanAnswer)} disabled={blocked} onChange={id => setBooleanAnswer(id === 'true')} />
      <ChoiceResultCard label="待发送的信息" seats={snapshot.seats} playerIds={truthPlayers} roleIds={[]} value={booleanAnswer} awaitingValue={booleanAnswer === undefined} />
      <button className="button button--primary" disabled={blocked || booleanAnswer === undefined} onClick={() => submit({ ...truth, yes: booleanAnswer! })}>发送信息</button>
    </> : <>
      <label className="field"><span>答复</span><textarea disabled={blocked} value={raw} onChange={event => setRaw(event.target.value)} placeholder="按上方问题填写答复" /></label>
      <button disabled={blocked || !raw.trim()} className="button button--primary" onClick={() => { try { submit(JSON.parse(raw)); setError(''); } catch { setError('请按问题所示的格式填写答复'); } }}>提交答复</button>{error && <p role="alert">{error}</p>}
    </>}
  </ActionFrame>;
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
  if (decision && ['choosePlayer', 'chooseRole', 'bluffs'].includes(decision.type)) return <SelectionAction key={props.action.id} {...props} />;
  return <ChoiceCard key={`${props.action.id}:${props.action.stage}`} {...props} />;
}
import { GrimoirePreparation } from '../panels/GrimoirePanel';
import { SectsDecisionAction } from './SectsDecisionAction';
