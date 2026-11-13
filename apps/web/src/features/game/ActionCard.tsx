import { useActionDraft } from './night/useActionDraft';
import { TypedDecisionAction } from './TypedDecisionAction';
import { useState } from 'react';
import { Moon } from 'lucide-react';
import { PairInformationAction } from './night/PairInformationAction';
import { DirectTargetAction } from './night/DirectTargetAction';
import { FortuneTellerAction } from './night/FortuneTellerAction';
import { CharacterToken } from './night/InformationTokens';
import { nightActionName } from './night/actionNames';
import { InformationContent } from './night/NightInformation';
import { roleById } from './catalog';
import type { Command, NightAction, RoomSnapshot } from './model';
import type { BeginSelection } from './StaticPanels';
import { Clock } from './StaticPanels';
export type SendCommand = (command: Command, message?: string) => boolean;
type Props = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number };
function ChoiceCard({ action, snapshot, begin, send, now }: Props) {
  const playerDraft = useActionDraft(action, snapshot, action.eligiblePlayers);
  const roleDraft = useActionDraft(action, snapshot, action.eligibleRoles, action.roleTargets);
  const players = playerDraft.picks, roles = roleDraft.picks;
  const setPlayers = playerDraft.choose, setRoles = roleDraft.choose;
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  const [numericAnswer, setNumericAnswer] = useState('');
  const [booleanAnswer, setBooleanAnswer] = useState<boolean | undefined>();
  const decision = action.decision;
  const reference = decision?.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : {};
  const truth = reference.truth && typeof reference.truth === 'object' && !Array.isArray(reference.truth) ? reference.truth : {};
  const blocked = playerDraft.blocked || roleDraft.blocked;
  const submit = (answer: Command['answer']) => send({ type: 'answer', actionId: action.id, answer });
  if (action.canAnswer === false) return <div className="game-waiting"><Moon size={24} />{action.draftNotice && <p role="status">{action.draftNotice}</p>}<p>{action.status === 'delegated' ? '行动已超时，由说书人托管选择。' : '等待获授权的玩家完成选择…'}</p></div>;
  return <section className="action-card game-stack">{(action.draftNotice || playerDraft.notice || roleDraft.notice) && <p role="status">{action.draftNotice || playerDraft.notice || roleDraft.notice}</p>}<h3>{nightActionName(action)}</h3><p className="ability-description">{action.canAdjust ? '该玩家醉酒或中毒，请选择本次告知的信息。' : decision?.prompt ?? action.trigger}</p>
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label="本次行动剩余" />}
    {action.status === 'delegated' && <p className="muted">行动已超时，当前由说书人托管选择。</p>}
    {decision?.type === 'recognition' ? <><InformationContent info={{ id: action.id, channel: 'setup', messageType: 'evilRecognition', sourceRoleId: action.roleId, round: snapshot.round, playerIds: [], text: '', recognition: { demonId: String((reference.demon as { seat?: number })?.seat ?? ''), minionIds: Array.isArray(reference.minions) ? reference.minions.map(player => String((player as { seat: number }).seat)) : [] } }} seats={snapshot.seats} /><button className="button button--primary" disabled={blocked} onClick={() => submit(true)}>发送信息</button></> : action.roleId === '__bluffs' && action.stage === 'decision' ? <><div className="information-tokens">{action.roleTargets.map(id => <CharacterToken key={id} roleId={id} />)}</div><button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'resolve', actionId: action.id })}>发送信息</button></> : decision?.type === 'choosePlayer' ? <>
      {decision.min === 0 && <button className="button button--secondary" disabled={blocked} onClick={() => send({ type: 'submitAction', actionId: action.id, ids: [] })}>不替死</button>}
      <div className="button-row">{action.eligiblePlayers.map(id => <button key={id} className="button button--secondary" aria-pressed={players.includes(id)} disabled={blocked || (!players.includes(id) && players.length >= decision.max)} onClick={() => setPlayers(players.includes(id) ? players.filter(value => value !== id) : [...players, id])}>{id}号 · {snapshot.seats.find(seat => seat.id === id)?.name}</button>)}</div>
      <button className="selection-slot" disabled={blocked} onClick={() => begin({ kind: 'players', count: decision.max, eligible: action.eligiblePlayers, title: decision.prompt, complete: setPlayers })}>从圆桌选择 {decision.max} 名玩家</button>
      <button className="button button--primary" disabled={blocked || players.length < decision.min || players.length > decision.max} onClick={() => send({ type: 'submitAction', actionId: action.id, ids: players })}>确认选择</button>
    </> : decision?.type === 'chooseRole' || decision?.type === 'bluffs' ? <>
      <button className="selection-slot" disabled={blocked} onClick={() => begin({ kind: 'roles', count: decision.max, eligible: action.eligibleRoles, title: `选择 ${decision.max} 个角色`, complete: setRoles })}>{roles.length ? roles.map(id => roleById(id)?.name ?? id).join('、') : `选择 ${decision.max} 个角色`}</button>
      <button className="button button--primary" disabled={blocked || roles.length < decision.min || roles.length > decision.max} onClick={() => send({ type: 'submitAction', actionId: action.id, roleIds: roles })}>确认选择</button>
    </> : decision?.type === 'chooseAlignment' ? <div className="button-row"><button disabled={blocked} className="button button--secondary" onClick={() => submit('good')}>善良</button><button disabled={blocked} className="button button--secondary" onClick={() => submit('evil')}>邪恶</button></div> : typeof truth.count === 'number' ? <>
      <label className="field"><span>告知数量</span><input type="number" value={numericAnswer} onChange={event=>setNumericAnswer(event.target.value)} /></label><button className="button button--primary" disabled={blocked || numericAnswer === '' || !Number.isInteger(Number(numericAnswer))} onClick={()=>submit({...truth,count:Number(numericAnswer)})}>发送信息</button>
    </> : typeof truth.yes === 'boolean' ? <>
      <div className="button-row"><button className="button button--secondary" disabled={blocked} aria-pressed={booleanAnswer===true} onClick={()=>setBooleanAnswer(true)}>是</button><button className="button button--secondary" disabled={blocked} aria-pressed={booleanAnswer===false} onClick={()=>setBooleanAnswer(false)}>否</button></div><button className="button button--primary" disabled={blocked || booleanAnswer===undefined} onClick={()=>submit({...truth,yes:booleanAnswer!})}>发送信息</button>
    </> : <>
      <label className="field"><span>答复</span><textarea value={raw} onChange={event => setRaw(event.target.value)} placeholder="按上方问题填写答复" /></label>
      <button disabled={blocked || !raw.trim()} className="button button--primary" onClick={() => { try { submit(JSON.parse(raw)); setError(''); } catch { setError('请按问题所示的格式填写答复'); } }}>提交答复</button>{error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
export function ActionCard(props: Props) {
  if (props.action.stage === 'complete') return <section className="action-card game-stack">
    <p role="status">{props.action.result ?? '选择已记录。'}</p>
    {props.action.targets.length > 0 && <p>已选择：{props.action.targets.map(id => { const seat = props.snapshot.seats.find(seat => seat.id === id); return seat ? `${seat.number}号 · ${seat.name}` : id; }).join('、')}</p>}
    {props.action.roleTargets.length > 0 && <p>已选择角色：{props.action.roleTargets.map(id => roleById(id)?.name ?? id).join('、')}</p>}
  </section>;
  const decision = props.action.decision;
  if (decision?.type === 'grimoire' && decision.grimoire) return <GrimoirePreparation key={decision.id} decision={decision} snapshot={props.snapshot} send={props.send} />;
  if (decision && ['information', 'confirmation', 'registerPlayer'].includes(decision.type)) return <TypedDecisionAction key={decision.id} {...props} />;
  if (decision?.type === 'pairInformation' || props.action.informationChoice) return <PairInformationAction {...props} />;
  if (decision?.type === 'choosePlayer' && decision.min === decision.max && decision.max === 1 && decision.kind !== 'storyteller') return <DirectTargetAction {...props} />;
  if (decision?.type === 'choosePlayer' && decision.min === 2 && decision.max === 2 && props.action.roleId === 'Fortuneteller') return <FortuneTellerAction {...props} />;
  return <ChoiceCard key={props.action.stage} {...props} />;
}
import { GrimoirePreparation } from './GrimoirePanel';
