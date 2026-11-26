import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import type { PanelProps } from '../panels/types';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { declarationOwner } from './useDeclarationReview';
import { PrivateVisit } from './PrivateVisit';
import { RoleName } from '../text/GameText';

type Retry = { intentId: string; day?: number } & ({ type?: 'slayer' | 'moonchild' | 'klutz'; id: string } | { type: 'statement'; text: string } | { type: 'juggler'; guesses: {id:string;roleId:string}[] });
/** 每种声明角色在每天各有一次机会；服务端按角色类型记录用量。 */
function usedToday(snapshot: RoomSnapshot, roleId: string) {
  const meta = snapshot.dayAbilities?.find(ability=>ability.role===roleId.toLowerCase());
  if (meta) return meta.remaining <= 0;
  const key = roleId === 'Juggler' ? 'roleGuess' : roleId === 'Klutz' ? 'custom' : roleId.toLowerCase();
  return (snapshot.usedDeclarationsToday ?? []).includes(key)
    || [snapshot.pendingDeclarationReview, snapshot.declarationReviewResult]
      .some(item => item && item.day === snapshot.round && declarationOwner(snapshot, item.actor) && 'claim' in item && item.claim.type === key);
}

/** 死后的第一个白天：夜死由黎明公告、白天死亡由当日公告确认。 */
function diedToday(snapshot: RoomSnapshot, seatNumber: number) {
  const dawnDeath = snapshot.dawn?.day === snapshot.round && snapshot.dawn.deathIds.includes(String(seatNumber));
  return dawnDeath || snapshot.journal.some(entry => entry.day === snapshot.round
    && entry.event.type === 'life.announced'
    && entry.event.seat === seatNumber
    && !entry.event.alive);
}

/**
 * 和猎手一样，任何玩家都能公开表演这次能力 —— 入口不核对真实角色，
 * 只确认本人已死且仍处在死后的第一个白天。真假由插件在服务器端认出。
 */
function moonchildAvailable(snapshot: RoomSnapshot) {
  if (snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId) return false;
  const seat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  if (seat?.alive !== false || !diedToday(snapshot, seat.number)) return false;
  return !['accepting', 'debate', 'vote'].includes(snapshot.dayStage);
}
function klutzAvailable(snapshot: RoomSnapshot) {
  const meta=snapshot.dayAbilities?.find(ability=>ability.role==='klutz');
  if (!meta) return moonchildAvailable(snapshot);
  return snapshot.phase==='day' && snapshot.viewer==='player' && snapshot.seats.find(seat=>seat.id===snapshot.selfSeatId)?.alive===false
    && meta.publiclyDead===true && meta.remaining>0 && !['accepting','debate','vote'].includes(snapshot.dayStage);
}

function claimTargets(snapshot: RoomSnapshot, roleId: string) {
  if (!roleId || snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || snapshot.pendingDeclaration || usedToday(snapshot, roleId)) return [];
  if (roleId === 'Moonchild' || roleId === 'Klutz') return snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id);
  if (['accepting', 'execution', 'complete'].includes(snapshot.dayStage)) return [];
  return snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
}

function readRetry(key: string, day: number): Retry | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!value || typeof value.intentId !== 'string') return null;
    if (value.day !== undefined && value.day !== day) { sessionStorage.removeItem(key); return null; }
    if (value.type === 'statement' && typeof value.text === 'string') return value;
    if (value.type === 'juggler' && Array.isArray(value.guesses) && value.guesses.length > 0 && value.guesses.length <= 5 && value.guesses.every((guess:{id?:unknown;roleId?:unknown}) => typeof guess.id === 'string' && typeof guess.roleId === 'string')) return value;
    return (value.type === undefined || value.type === 'slayer' || value.type === 'moonchild' || value.type === 'klutz') && typeof value.id === 'string' ? value : null;
  } catch { return null; }
}

/** Cache only the submitted public claim and retry token, scoped to the game, seat and day. */
export function DeclarationPanel(props: PanelProps) {
  const { snapshot } = props;
  const key = `declaration:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.selfSeatId}`;
  return <div className="game-panel-body game-stack">
    <PrivateVisit key={`private:${key}:${snapshot.round}:${snapshot.myRole?.roleId}:${snapshot.dayAbilities?.[0]?.epoch}`} snapshot={snapshot} send={props.send} />
    <DeclarationForm key={`${key}:${snapshot.round}`} {...props} storageKey={key} />
  </div>;
}

function DeclarationForm({ snapshot, send, begin, storageKey: key }: PanelProps & { storageKey: string }) {
  const [retry, setRetry] = useState<Retry | null>(() => readRetry(key, snapshot.round));
  const submitted = useRef(retry);
  const [roleId, setRoleId] = useState('');
  const [target, setTarget] = useState('');
  const [statement, setStatement] = useState('');
  const [guesses, setGuesses] = useState([{id:'',roleId:''}]);
  const guessLimit = snapshot.dayAbilities?.find(ability=>ability.role==='juggler')?.remaining ?? 5;
  const gossipAvailable = snapshot.script?.roles.includes('Gossip')
    && snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive === true;
  const availableRoles = ['Slayer', ...(moonchildAvailable(snapshot) ? ['Moonchild'] : []), ...(gossipAvailable ? ['Gossip'] : []), ...(snapshot.script?.roles.includes('Juggler') && snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive ? ['Juggler'] : []), ...(snapshot.script?.roles.includes('Klutz') && klutzAvailable(snapshot) ? ['Klutz'] : [])]
    .filter(role => !usedToday(snapshot, role));
  const consumed = availableRoles.length === 0;
  const stageBlocked = roleId === 'Moonchild' || roleId === 'Klutz'
    ? ['accepting', 'debate', 'vote'].includes(snapshot.dayStage)
    : ['accepting', 'execution', 'complete'].includes(snapshot.dayStage);
  const inert = snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || remoteWriteBlocked(snapshot) || !!snapshot.pendingDeclaration || !!snapshot.pendingDeclarationReview;
  const baseBlocked = inert || (roleId === 'Moonchild' && !moonchildAvailable(snapshot)) || (!!roleId && stageBlocked);
  const blocked = baseBlocked || consumed;
  const submitBlocked = blocked || (!!roleId && usedToday(snapshot, roleId));
  // 角色选择器只随面板整体状态禁用：若跟随所选角色的阶段限制，处决/收尾阶段选中猎手后会无法改选或清空。
  const rolePickerBlocked = inert || consumed;
  const eligible = claimTargets(snapshot, roleId);
  const targetName = (roleId === 'Slayer' || roleId === 'Moonchild' || roleId === 'Klutz') && eligible.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
  useEffect(() => { if (target && !targetName) setTarget(current => current === target ? '' : current); }, [target, targetName]);
  useEffect(() => {
    if (!retry) return;
    const ownReview = [snapshot.pendingDeclarationReview, snapshot.declarationReviewResult]
      .some(item => item?.id === retry.intentId && declarationOwner(snapshot, item.actor));
    const ownCeremony = [snapshot.pendingDeclaration, snapshot.declarationResult]
      .some(item => item?.intentId === retry.intentId && declarationOwner(snapshot, item.actor));
    if (ownReview || ownCeremony || snapshot.completedDeclarationIntents?.includes(retry.intentId)) {
      try { sessionStorage.removeItem(key); } catch { /* Authoritative state still clears the in-memory retry. */ }
      submitted.current = null; setRetry(null); setRoleId(''); setTarget('');
    }
  }, [snapshot, retry, key]);
  function submit(intent?: Retry) {
    if (intent ? submitBlocked : baseBlocked) return;
    const value = intent ?? submitted.current;
    if (!value || (submitted.current && value.intentId !== submitted.current.intentId)) return;
    if (value.type !== 'statement' && value.type !== 'juggler' && !value.id) return;
    submitted.current = value;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Retry remains available for this mounted view. */ }
    setRetry(value);
    send(value.type === 'juggler' ? { type: 'jugglerClaim', ids: value.guesses.map(guess=>guess.id), roleIds:value.guesses.map(guess=>guess.roleId),intentId:value.intentId }
      : value.type === 'klutz' ? { type:'klutzClaim',id:value.id,intentId:value.intentId }
      : value.type === 'statement'
      ? { type: 'publicClaim', text: value.text, intentId: value.intentId }
      : value.type === 'moonchild' ? { type: 'moonchildClaim', id: value.id, intentId: value.intentId }
      : { type: 'slayerClaim', id: value.id, intentId: value.intentId });
  }
  const chooseRole = (id = '') => {
    setRoleId(id);
    if (id !== roleId) setTarget('');
  };
  return <section className="game-stack" data-selection-form><h3>公开声明</h3>
    {!retry && consumed && <p className="game-callout" role="status">今日各角色的公开声明机会已使用，明天可再次提交。</p>}
    {retry ? <><p role="status">这次声明等待服务器确认。重连后可用同一声明继续，不会重复提交。</p><button className="button button--primary" disabled={baseBlocked} onClick={() => submit()}>重试同一声明</button></> : <>
      {availableRoles.length > 0 && <div className="declaration-quick-roles" role="group" aria-label="可公开声明的角色">
        {availableRoles.map(id => <button key={id} type="button" className="button button--secondary" aria-pressed={id === roleId} disabled={rolePickerBlocked} onClick={() => chooseRole(id)}>
          <RoleIcon role={roleById(id)} size={36} /><RoleName id={id} />
        </button>)}
      </div>}
      <RoleSelection snapshot={snapshot} begin={begin} eligible={availableRoles} selected={roleId ? [roleId] : []} min={0} label="公开声明角色" title="选择公开声明的角色" disabled={rolePickerBlocked}
        onChange={([id]) => chooseRole(id)} onCancel={() => { setRoleId(roleId); setTarget(target); }} />
      {roleId === 'Slayer' && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={() => claimTargets(snapshot, roleId)} selected={targetName ? [target] : []} label="猎手声明目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将提交你对 {targetName.number}号 {targetName.name} 使用猎手能力的声明，等待说书人审核。</p>}
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !targetName} onClick={() => { if (targetName) submit({ type: 'slayer', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>确认公开声明</button>
      </>}
      {roleId === 'Moonchild' && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={() => claimTargets(snapshot, roleId)} selected={targetName ? [target] : []} label="月之子选择目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将公开选择 {targetName.number}号 {targetName.name}，等待说书人审核；若他善良，他将在当晚死亡。</p>}
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !targetName} onClick={() => { if (targetName) submit({ type: 'moonchild', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>确认公开选择</button>
      </>}
      {roleId === 'Gossip' && <>
        <label className="field"><span>造谣者声明</span>
          <textarea aria-label="造谣者声明" rows={3} maxLength={2000} value={statement} disabled={submitBlocked} onChange={event => setStatement(event.target.value)} />
        </label>
        <p className="muted">每天可公开发表一条声明。说书人会裁定真假；正确声明可能在当晚造成一名玩家死亡。</p>
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !statement.trim()} onClick={() => {
          const text = statement.trim();
          if (text) submit({ type: 'statement', text, intentId: crypto.randomUUID(), day: snapshot.round });
        }}>确认公开造谣</button>
      </>}
      {roleId === 'Klutz' && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={targetName ? [target] : []} label="呆瓜选择目标" disabled={blocked} onChange={([id])=>setTarget(id??'')} />
        <p className="muted">公开选择一名存活玩家；若他是邪恶的，你的阵营落败。</p>
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !targetName} onClick={()=>targetName && submit({type:'klutz',id:target,intentId:crypto.randomUUID(),day:snapshot.round})}>确认呆瓜选择</button>
      </>}
      {roleId === 'Juggler' && <>
        <p className="muted">公开猜测至多五次玩家角色。只有你作为杂耍艺人的首个白天才会产生真实信息。</p>
        {guesses.map((guess,index)=><div className="juggler-guess-row" key={index}>
          <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={guess.id?[guess.id]:[]} label={`第${index+1}次猜测玩家`} disabled={blocked} onChange={([id])=>setGuesses(current=>current.map((value,i)=>i===index?{...value,id:id??''}:value))} />
          <RoleSelection snapshot={snapshot} begin={begin} eligible={snapshot.script?.roles??[]} selected={guess.roleId?[guess.roleId]:[]} label={`第${index+1}次猜测角色`} disabled={blocked} onChange={([id])=>setGuesses(current=>current.map((value,i)=>i===index?{...value,roleId:id??''}:value))} />
          {guesses.length > 1 && <button type="button" className="button button--ghost" aria-label={`移除第${index + 1}次猜测`} disabled={blocked} onClick={() => setGuesses(current => current.filter((_, i) => i !== index))}><X size={16} aria-hidden="true" /></button>}
        </div>)}
        <button className="button button--secondary" disabled={blocked || guesses.length>=guessLimit} onClick={()=>setGuesses(current=>[...current,{id:'',roleId:''}])}>增加一次猜测</button>
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || guesses.length>guessLimit || guesses.some(guess=>!eligible.includes(guess.id)||!snapshot.script?.roles.includes(guess.roleId))} onClick={()=>submit({type:'juggler',guesses,intentId:crypto.randomUUID(),day:snapshot.round})}>确认公开猜测</button>
      </>}
    </>}
  </section>;
}
