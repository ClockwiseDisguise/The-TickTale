import { useCopy } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from '../panels/types';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { declarationOwner } from './useDeclarationReview';
import { PrivateVisit } from './PrivateVisit';
import { playerName } from '../text/playerName';

type Retry = { intentId: string; day?: number } & ({ type?: 'slayer' | 'moonchild' | 'klutz'; id: string } | { type: 'statement'; text: string } | { type: 'juggler'; guesses: {id:string;roleId:string}[] });
function jugglerRemaining(snapshot: RoomSnapshot) {
  const meta = snapshot.dayAbilities?.find(ability => ability.role === 'juggler');
  if (meta) return meta.remaining;
  const self = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const used = snapshot.journal.reduce((count, entry) => entry.day === snapshot.round && entry.event.type === 'public.claim'
    && entry.event.seat === self && entry.event.claim.type === 'roleGuess' ? count + entry.event.claim.guesses.length : count, 0);
  return Math.max(0, 5 - used);
}
/** 额度按公开声明种类判断；杂耍艺人的五组猜测可以分批提交。 */
function usedToday(snapshot: RoomSnapshot, roleId: string) {
  if (roleId === 'Juggler') return jugglerRemaining(snapshot) <= 0;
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
  if ((roleId === 'Gossip' || roleId === 'Juggler') && !['chat', 'nominations'].includes(snapshot.dayStage)) return [];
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
  return <><DeclarationForm key={`${key}:${snapshot.round}`} {...props} storageKey={key} />
    <PrivateVisit snapshot={snapshot} send={props.send} begin={props.begin} /></>;
}

function DeclarationForm({ snapshot, send, begin, storageKey: key }: PanelProps & { storageKey: string }) {
  const { t } = useCopy();
  const [retry, setRetry] = useState<Retry | null>(() => readRetry(key, snapshot.round));
  const submitted = useRef(retry);
  const [roleId, setRoleId] = useState('');
  const [target, setTarget] = useState('');
  const [statement, setStatement] = useState('');
  const [guesses, setGuesses] = useState([{id:'',roleId:''}]);
  const guessLimit = jugglerRemaining(snapshot);
  const gossipAvailable = snapshot.script?.roles.includes('Gossip')
    && snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive === true;
  const availableRoles = ['Slayer', ...(moonchildAvailable(snapshot) ? ['Moonchild'] : []), ...(gossipAvailable ? ['Gossip'] : []), ...(snapshot.script?.roles.includes('Juggler') && snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive ? ['Juggler'] : []), ...(snapshot.script?.roles.includes('Klutz') && klutzAvailable(snapshot) ? ['Klutz'] : [])]
    .filter(role => !usedToday(snapshot, role));
  const consumed = availableRoles.length === 0;
  const stageBlocked = roleId === 'Moonchild' || roleId === 'Klutz'
    ? ['accepting', 'debate', 'vote'].includes(snapshot.dayStage)
    : roleId === 'Gossip' || roleId === 'Juggler' ? !['chat', 'nominations'].includes(snapshot.dayStage)
    : ['accepting', 'execution', 'complete'].includes(snapshot.dayStage);
  const inert = snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || remoteWriteBlocked(snapshot) || !!snapshot.pendingDeclaration || !!snapshot.pendingDeclarationReview;
  const baseBlocked = inert || (roleId === 'Moonchild' && !moonchildAvailable(snapshot)) || (!!roleId && stageBlocked);
  const blocked = baseBlocked || consumed;
  const submitBlocked = blocked || (!!roleId && usedToday(snapshot, roleId));
  // 角色选择器只随面板整体状态禁用：若跟随所选角色的阶段限制，处决/收尾阶段选中猎手后会无法改选或清空。
  const rolePickerBlocked = inert || consumed;
  const eligible = claimTargets(snapshot, roleId);
  const targetName = (roleId === 'Slayer' || roleId === 'Moonchild' || roleId === 'Klutz') && eligible.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
  const name = (id: string) => { const seat = snapshot.seats.find(seat => seat.id === id); return seat ? playerName(seat.number, seat.name) : `${id}号`; };
  const roleName = (id: string) => snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? id;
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
    const accepted = send(value.type === 'juggler' ? { type: 'jugglerClaim', ids: value.guesses.map(guess=>guess.id), roleIds:value.guesses.map(guess=>guess.roleId),intentId:value.intentId }
      : value.type === 'klutz' ? { type:'klutzClaim',id:value.id,intentId:value.intentId }
      : value.type === 'statement'
      ? { type: 'publicClaim', text: value.text, intentId: value.intentId }
      : value.type === 'moonchild' ? { type: 'moonchildClaim', id: value.id, intentId: value.intentId }
      : { type: 'slayerClaim', id: value.id, intentId: value.intentId });
    if (!accepted) { submitted.current = null; setRetry(null); try { sessionStorage.removeItem(key); } catch { /* The draft remains editable. */ } }
  }
  return <div className="game-panel-body game-stack" data-selection-form><h3>{t('公开声明')}</h3>
    {!retry && consumed && <p className="game-callout" role="status">今日的公开声明机会已用完，次日可再次提交。</p>}
    {retry ? <>
      {retry.type === 'statement' ? <><p>你今天提交了这条声明：</p><p>{retry.text}</p></>
        : retry.type === 'juggler' ? <><p>你本次提交了以下公开猜测：</p><ol>{retry.guesses.map((guess,index) => <li key={index}>{name(guess.id)}{t('是')}{roleName(guess.roleId)}</li>)}</ol></>
        : <><p>你本次公开选择的目标是：</p><p>{name(retry.id)}</p></>}
      <p role="status">内容已提交</p><p className="muted">等待说书人处理本次声明；重连后可使用同一记录重新提交。</p>
      <button className="button button--primary" disabled={baseBlocked} onClick={() => submit()}>重新提交</button></> : <>
      <RoleSelection snapshot={snapshot} begin={begin} eligible={availableRoles} selected={roleId ? [roleId] : []} min={0} label={t('公开声明角色')} title={t('选择公开声明的角色')} disabled={rolePickerBlocked}
        onChange={([id]) => { setRoleId(id ?? ''); if (id !== roleId) setTarget(''); }} onCancel={() => { setRoleId(roleId); setTarget(target); }} />
      {stageBlocked && (roleId === 'Gossip' || roleId === 'Juggler') && <p role="status">该声明只能在发言或提名等待阶段提交。</p>}
      {roleId === 'Slayer' && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={() => claimTargets(snapshot, roleId)} selected={targetName ? [target] : []} label="猎手声明目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将公开声明对 {targetName.number}号 {targetName.name} 使用猎手能力，等待说书人确认。</p>}
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !targetName} onClick={() => { if (targetName) submit({ type: 'slayer', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>{t('确认公开声明')}</button>
      </>}
      {roleId === 'Moonchild' && <>
        <p>请选择一名存活玩家，公开声明月之子能力：</p>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={() => claimTargets(snapshot, roleId)} selected={targetName ? [target] : []} label="月之子选择目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将公开选择 {targetName.number}号 {targetName.name}，等待说书人确认；若其为善良，他将在当晚死亡。</p>}
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !targetName} onClick={() => { if (targetName) submit({ type: 'moonchild', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>确认公开选择</button>
      </>}
      {roleId === 'Gossip' && <>
        <p>请填写你今天的正式声明：</p>
        <label className="game-field"><span>造谣者声明</span>
          <textarea aria-label="造谣者声明" rows={3} maxLength={2000} value={statement} disabled={submitBlocked} onChange={event => setStatement(event.target.value)} />
        </label>
        <p className="game-muted">每天可公开发表一条声明。说书人会裁定真假；正确声明可能在当晚造成一名玩家死亡。</p>
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !statement.trim()} onClick={() => {
          const text = statement.trim();
          if (text) submit({ type: 'statement', text, intentId: crypto.randomUUID(), day: snapshot.round });
        }}>{t('提交声明')}</button>
      </>}
      {roleId === 'Klutz' && <>
        <p>请选择一名存活玩家，公开声明呆瓜能力：</p>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={targetName ? [target] : []} label="呆瓜选择目标" disabled={blocked} onChange={([id])=>setTarget(id??'')} />
        <p className="muted">公开选择一名存活玩家；若他是邪恶的，你的阵营落败。</p>
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || !targetName} onClick={()=>targetName && submit({type:'klutz',id:target,intentId:crypto.randomUUID(),day:snapshot.round})}>确认呆瓜选择</button>
      </>}
      {roleId === 'Juggler' && <>
        <p>请填写要公开的玩家与角色猜测：</p>
        <p className="muted">获得该能力后的首个白天，可分批公开累计最多五组猜测；同一玩家或组合可以重复。</p>
        <p>本次 {guesses.length} 组；当前可提交 {guessLimit} 组。</p>
        {guesses.map((guess,index)=><div className="game-section game-stack" key={index}>
          <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={guess.id?[guess.id]:[]} label={`第${index+1}次猜测玩家`} disabled={blocked} onChange={([id])=>setGuesses(current=>current.map((value,i)=>i===index?{...value,id:id??''}:value))} />
          <RoleSelection snapshot={snapshot} begin={begin} eligible={snapshot.script?.roles??[]} selected={guess.roleId?[guess.roleId]:[]} label={`第${index+1}次猜测角色`} disabled={blocked} onChange={([id])=>setGuesses(current=>current.map((value,i)=>i===index?{...value,roleId:id??''}:value))} />
          {guesses.length>1&&<button className="button button--ghost" disabled={blocked} onClick={()=>setGuesses(current=>current.filter((_,i)=>i!==index))}>移除第{index+1}次猜测</button>}
        </div>)}
        <button className="button button--secondary" disabled={blocked || guesses.length>=guessLimit} onClick={()=>setGuesses(current=>[...current,{id:'',roleId:''}])}>增加一次猜测</button>
        <button className="button button--primary" data-selection-submit disabled={submitBlocked || guesses.length>guessLimit || guesses.some(guess=>!eligible.includes(guess.id)||!snapshot.script?.roles.includes(guess.roleId))} onClick={()=>submit({type:'juggler',guesses,intentId:crypto.randomUUID(),day:snapshot.round})}>{t('确认选择')}</button>
      </>}
    </>}
  </div>;
}
