import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from '../panels/types';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { declarationOwner } from './useDeclarationReview';

type Retry = { intentId: string; day?: number } & ({ type?: 'slayer' | 'moonchild'; id: string } | { type: 'statement'; text: string });
/** 每种声明角色在每天各有一次机会；服务端按角色类型记录用量。 */
function usedToday(snapshot: RoomSnapshot, roleId: string) {
  const key = roleId.toLowerCase();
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

function claimTargets(snapshot: RoomSnapshot, roleId: string) {
  if (!roleId || snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || snapshot.pendingDeclaration || usedToday(snapshot, roleId)) return [];
  if (roleId === 'Moonchild') return snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id);
  if (['accepting', 'execution', 'complete'].includes(snapshot.dayStage)) return [];
  return snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
}

function readRetry(key: string, day: number): Retry | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!value || typeof value.intentId !== 'string') return null;
    if (value.day !== undefined && value.day !== day) { sessionStorage.removeItem(key); return null; }
    if (value.type === 'statement' && typeof value.text === 'string') return value;
    return (value.type === undefined || value.type === 'slayer' || value.type === 'moonchild') && typeof value.id === 'string' ? value : null;
  } catch { return null; }
}

/** Cache only the submitted public claim and retry token, scoped to the game, seat and day. */
export function DeclarationPanel(props: PanelProps) {
  const { snapshot } = props;
  const key = `declaration:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.selfSeatId}`;
  return <DeclarationForm key={`${key}:${snapshot.round}`} {...props} storageKey={key} />;
}

function DeclarationForm({ snapshot, send, begin, storageKey: key }: PanelProps & { storageKey: string }) {
  const [retry, setRetry] = useState<Retry | null>(() => readRetry(key, snapshot.round));
  const submitted = useRef(retry);
  const [roleId, setRoleId] = useState('');
  const [target, setTarget] = useState('');
  const [statement, setStatement] = useState('');
  const gossipAvailable = snapshot.script?.roles.includes('Gossip')
    && snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive === true;
  const availableRoles = ['Slayer', ...(moonchildAvailable(snapshot) ? ['Moonchild'] : []), ...(gossipAvailable ? ['Gossip'] : [])]
    .filter(role => !usedToday(snapshot, role));
  const consumed = availableRoles.length === 0;
  const stageBlocked = roleId === 'Moonchild'
    ? ['accepting', 'debate', 'vote'].includes(snapshot.dayStage)
    : ['accepting', 'execution', 'complete'].includes(snapshot.dayStage);
  const inert = snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || remoteWriteBlocked(snapshot) || !!snapshot.pendingDeclaration || !!snapshot.pendingDeclarationReview;
  const baseBlocked = inert || (roleId === 'Moonchild' && !moonchildAvailable(snapshot)) || (!!roleId && stageBlocked);
  const blocked = baseBlocked || consumed;
  const submitBlocked = blocked || (!!roleId && usedToday(snapshot, roleId));
  // 角色选择器只随面板整体状态禁用：若跟随所选角色的阶段限制，处决/收尾阶段选中猎手后会无法改选或清空。
  const rolePickerBlocked = inert || consumed;
  const eligible = claimTargets(snapshot, roleId);
  const targetName = (roleId === 'Slayer' || roleId === 'Moonchild') && eligible.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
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
    if (value.type !== 'statement' && !value.id) return;
    submitted.current = value;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Retry remains available for this mounted view. */ }
    setRetry(value);
    send(value.type === 'statement'
      ? { type: 'publicClaim', text: value.text, intentId: value.intentId }
      : value.type === 'moonchild' ? { type: 'moonchildClaim', id: value.id, intentId: value.intentId }
      : { type: 'slayerClaim', id: value.id, intentId: value.intentId });
  }
  return <div className="game-panel-body game-stack"><h3>公开声明</h3>
    {!retry && consumed && <p className="game-callout" role="status">今日各角色的公开声明机会已使用，明天可再次提交。</p>}
    {retry ? <><p role="status">这次声明等待服务器确认。重连后可用同一声明继续，不会重复提交。</p><button className="button button--primary" disabled={baseBlocked} onClick={() => submit()}>重试同一声明</button></> : <>
      <RoleSelection snapshot={snapshot} begin={begin} eligible={availableRoles} selected={roleId ? [roleId] : []} min={0} label="公开声明角色" title="选择公开声明的角色" disabled={rolePickerBlocked}
        onChange={([id]) => { setRoleId(id ?? ''); if (id !== roleId) setTarget(''); }} onCancel={() => { setRoleId(roleId); setTarget(target); }} />
      {roleId === 'Slayer' && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={() => claimTargets(snapshot, roleId)} selected={targetName ? [target] : []} label="猎手声明目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将提交你对 {targetName.number}号 {targetName.name} 使用猎手能力的声明，等待说书人审核。</p>}
        <button className="button button--primary" disabled={submitBlocked || !targetName} onClick={() => { if (targetName) submit({ type: 'slayer', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>确认公开声明</button>
      </>}
      {roleId === 'Moonchild' && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={() => claimTargets(snapshot, roleId)} selected={targetName ? [target] : []} label="月之子选择目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将公开选择 {targetName.number}号 {targetName.name}，等待说书人审核；若他善良，他将在当晚死亡。</p>}
        <button className="button button--primary" disabled={submitBlocked || !targetName} onClick={() => { if (targetName) submit({ type: 'moonchild', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>确认公开选择</button>
      </>}
      {roleId === 'Gossip' && <>
        <label className="game-field"><span>造谣者声明</span>
          <textarea aria-label="造谣者声明" rows={3} maxLength={2000} value={statement} disabled={submitBlocked} onChange={event => setStatement(event.target.value)} />
        </label>
        <p className="game-muted">每天可公开发表一条声明。说书人会裁定真假；正确声明可能在当晚造成一名玩家死亡。</p>
        <button className="button button--primary" disabled={submitBlocked || !statement.trim()} onClick={() => {
          const text = statement.trim();
          if (text) submit({ type: 'statement', text, intentId: crypto.randomUUID(), day: snapshot.round });
        }}>确认公开造谣</button>
      </>}
    </>}
  </div>;
}
