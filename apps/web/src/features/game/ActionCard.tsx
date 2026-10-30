import { PairInformationAction } from './night/PairInformationAction';
import { AnswerAction } from './night/AnswerAction';
import { CharacterToken } from './night/InformationTokens';
import { DirectTargetAction } from './night/DirectTargetAction';
import { RecognitionAction } from './night/RecognitionAction';
import { FortuneTellerAction } from './night/FortuneTellerAction';
import { SpyAction } from './night/SpyAction';
import { DIRECT_TARGET_ROLES, nightActionName } from './night/actionNames';
import { useEffect, useState } from 'react';
import { Check, Eye, Moon, Shield, Sparkles, Target } from 'lucide-react';
import { MODE_NAMES, roleById } from './catalog';
import type { Command, NightAction, RoomSnapshot } from './model';
import type { BeginSelection } from './StaticPanels';
import { Clock, RoleIcon } from './StaticPanels';
import { remoteWriteBlocked } from './model';

export type SendCommand = (command: Command, message?: string) => boolean;
function GenericActionCard({ action, snapshot, begin, send, host, now, demo }: { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number; demo?: boolean }) {
  const [players, setPlayers] = useState(action.targets); const [roles, setRoles] = useState(action.roleTargets); const [information, setInformation] = useState(action.result ?? '');
  useEffect(() => { setPlayers(action.targets); setRoles(action.roleTargets); setInformation(action.result ?? ''); }, [action.id, action.stage, snapshot.remote ? undefined : action.result, snapshot.remote ? undefined : action.targets, snapshot.remote ? undefined : action.roleTargets]);
  const role = roleById(action.roleId); const roleName = nightActionName(action);
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  // A demo action may exercise a different ability from the player's current role.
  const needsRoleContext = host || ![snapshot.myRole?.roleId, snapshot.myRole?.abilityRoleId].includes(action.roleId);
  const writeBlocked = snapshot.paused || remoteWriteBlocked(snapshot);
  const showDemo = demo ?? !snapshot.remote;
  const selectPlayers = () => begin({ kind: 'players', count: action.targetCount, eligible: action.eligiblePlayers, title: `选择 ${action.targetCount} 名玩家`, complete: setPlayers });
  const selectRoles = () => begin({ kind: 'roles', count: action.roleCount, eligible: action.eligibleRoles, title: `选择 ${action.roleCount} 个角色`, complete: setRoles });
  return <section className={`action-card ${action.status === 'delegated' ? 'action-card--delegated' : ''}`}>
    <div className="section-heading"><div><span className="eyebrow">{action.status === 'delegated' ? '说书人托管' : action.trigger ?? MODE_NAMES[action.mode]}</span>{needsRoleContext && <h3>{roleName}{host && ` · ${actor?.name}`}</h3>}</div>{needsRoleContext && <RoleIcon role={role} size={44} />}</div>
    {needsRoleContext && role && <p className="ability-description">{role.text}</p>}
    {action.deadline && <Clock deadline={action.deadline} now={now} paused={snapshot.paused && !snapshot.remote} label="本次行动剩余" />}
    {action.stage === 'offer' && <div className="game-stack"><p>剩余次数：<strong>{action.remainingUses ?? role?.limit ?? 1}</strong>（每局限 {role?.limit ?? 1} 次）。现在使用，还是留待之后？</p><div className="button-row"><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'offer', yes: true })}>使用能力</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'offer', yes: false })}>放弃（保留次数）</button></div></div>}
    {action.stage === 'choose' && action.canAnswer === false ? <div className="game-waiting"><Moon size={24} /><p>等待{actor?.name ?? '获授权的玩家'}完成选择…</p></div> : action.stage === 'choose' && <div className="game-stack">
      {action.targetCount > 0 && <button className="selection-slot" onClick={selectPlayers}><Target size={22} /><span><strong>{players.length ? players.map(id => `${snapshot.seats.find(seat => seat.id === id)?.number}号 ${snapshot.seats.find(seat => seat.id === id)?.name}`).join('、') : `选择 ${action.targetCount} 名玩家`}</strong><small>在左侧座位圆环中选择 · {players.length}/{action.targetCount}</small></span></button>}
      {action.roleId === '__bluffs' && roles.length > 0 && <div className="information-tokens">{roles.map(id => <div className="information-slot" key={id}><CharacterToken roleId={id} /><span>{roleById(id)?.name}</span></div>)}</div>}
      {action.roleCount > 0 && <button className="selection-slot" onClick={selectRoles}><Sparkles size={22} /><span><strong>{roles.length ? roles.map(id => roleById(id)?.name).join('、') : `选择 ${action.roleCount} 个角色`}</strong><small>在剧本信息中选择 · {roles.length}/{action.roleCount}</small></span></button>}
      <button className="button button--primary button--wide" disabled={writeBlocked || players.length !== action.targetCount || roles.length !== action.roleCount} onClick={() => send({ type: 'submitAction', ids: players, roleIds: roles })}><Check size={16} />{action.mode === 'M3' ? '确认行动' : '确认选择'}</button>
    </div>}
    {action.stage === 'decision' && (host ? <div className="game-stack">
      {(action.targets.length > 0 || action.roleTargets.length > 0) && <p className="choice-summary">玩家选择：{action.targets.map(id => snapshot.seats.find(seat => seat.id === id)?.name).join('、')} {action.roleTargets.map(id => roleById(id)?.name).join('、')}</p>}
      {action.roleId === '__bluffs' ? <><div className="information-tokens">{action.roleTargets.map(id => <div className="information-slot" key={id}><CharacterToken roleId={id} /><span>{roleById(id)?.name}</span></div>)}</div><button className="button button--primary button--wide" disabled={writeBlocked} onClick={() => send({ type: 'resolve', actionId: action.id }, '信息已发送')}>发送信息</button></> : ['M1', 'M2', 'M5'].includes(action.mode) ? <><div className={`game-callout ${action.canAdjust ? 'game-callout--warning' : ''}`}><Shield size={17} /><span>{action.canAdjust ? '此玩家醉酒或中毒，可以调整收到的信息。' : '此玩家健康，信息只读。核对后发送。'}</span></div><label className="field"><span>将发送给玩家的信息</span><textarea value={information} readOnly={!action.canAdjust} onChange={event => setInformation(event.target.value)} rows={3} /></label>{action.canAdjust && <details><summary>原始正确信息</summary><p>{action.result}</p></details>}<button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'resolve', text: information })}>发送{action.canAdjust && information !== action.result ? '调整后的' : ''}信息</button></> : action.mode === 'M6' ? <><p>生成本地演示状态的只读魔典快照。仅发送给当前角色持有者。</p><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'resolve' })}><Eye size={17} />发送魔典快照</button></> : <><p className="muted">审核目标、保护及特殊情况后裁定。醉酒/中毒能力不生效，限次仍会消耗。</p><div className="button-row"><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'resolve', yes: true })}>确认生效</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'resolve', yes: false })}>否决效果</button></div></>}
    </div> : <div className="game-waiting"><Moon size={24} /><p>选择已提交，等待说书人决策…</p>{showDemo && <button className="button button--ghost demo-control" onClick={() => send({ type: 'demoResolve' })}>演示：模拟说书人回复</button>}</div>)}
    {action.stage === 'information' && <div className="received-information"><span className="eyebrow">{action.mode === 'M6' ? '魔典情报' : '你获得了信息'}</span>{action.grimoire ? <div className="grimoire-grid">{action.grimoire.map(item => <article key={item.seat}><strong>{item.seat}号 · {item.name}</strong><span>{item.role}</span><small>{item.faction === 'good' ? '善良' : '邪恶'} · {item.states.join(' / ')}</small></article>)}</div> : <p className="information-result">{action.result}</p>}<button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'ack' })}>知道了</button></div>}
  </section>;
}

export function ActionCard(props: Parameters<typeof GenericActionCard>[0] & { demo?: boolean }) {
  if (props.action.roleId === 'Spy') return <SpyAction {...props} />;
  if (props.action.roleId === 'Fortuneteller') return <FortuneTellerAction {...props} />;
  if (DIRECT_TARGET_ROLES.includes(props.action.roleId)) return <DirectTargetAction {...props} />;
  if (['__minions', '__demon'].includes(props.action.roleId)) return <RecognitionAction {...props} />;
  if (['Washerwoman', 'Librarian', 'Investigator'].includes(props.action.roleId)) return <PairInformationAction {...props} />;
  if (['Empath', 'Undertaker'].includes(props.action.roleId) && props.action.stage !== 'choose') return <AnswerAction {...props} />;
  return <GenericActionCard {...props} />;
}
