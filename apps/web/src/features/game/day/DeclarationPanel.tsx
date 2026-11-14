import { useEffect, useRef, useState } from 'react';
import { Field } from '../../../shared/ui/Field';
import type { PanelProps } from '../panels/types';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import { PlayerSelection } from '../selection/SelectionChoices';
import { declarationOwner } from './useDeclarationReview';

type Retry = { intentId: string; day?: number } & ({ type?: 'slayer'; id: string } | { type: 'statement'; text: string });
function usedToday(snapshot: RoomSnapshot) {
  return snapshot.declarationUsedToday || [snapshot.pendingDeclarationReview, snapshot.declarationReviewResult]
    .some(item => item && item.day === snapshot.round && declarationOwner(snapshot, item.actor));
}

function claimTargets(snapshot: RoomSnapshot) {
  if (snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || snapshot.pendingDeclaration || usedToday(snapshot) || ['accepting', 'execution', 'complete'].includes(snapshot.dayStage)) return [];
  return snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
}

function readRetry(key: string, day: number): Retry | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!value || typeof value.intentId !== 'string') return null;
    if (value.day !== undefined && value.day !== day) { sessionStorage.removeItem(key); return null; }
    if (value.type === 'statement' && typeof value.text === 'string') return value;
    return (value.type === undefined || value.type === 'slayer') && typeof value.id === 'string' ? value : null;
  } catch { return null; }
}

/** Cache only the submitted public claim and retry token, scoped to the game, seat and day. */
export function DeclarationPanel(props: PanelProps) {
  const { snapshot } = props;
  const key = `slayer:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.selfSeatId}`;
  return <DeclarationForm key={`${key}:${snapshot.round}`} {...props} storageKey={key} />;
}

function DeclarationForm({ snapshot, send, begin, storageKey: key }: PanelProps & { storageKey: string }) {
  const [retry, setRetry] = useState<Retry | null>(() => readRetry(key, snapshot.round));
  const submitted = useRef(retry);
  const [choosing, setChoosing] = useState(false);
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const consumed = usedToday(snapshot);
  const blocked = snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || remoteWriteBlocked(snapshot) || !!snapshot.pendingDeclaration || !!snapshot.pendingDeclarationReview || consumed || ['accepting', 'execution', 'complete'].includes(snapshot.dayStage);
  const eligible = claimTargets(snapshot);
  const targetName = eligible.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
  useEffect(() => { if (target && !targetName) setTarget(current => current === target ? '' : current); }, [target, targetName]);
  useEffect(() => {
    if (!retry) return;
    const ownReview = [snapshot.pendingDeclarationReview, snapshot.declarationReviewResult]
      .some(item => item?.id === retry.intentId && declarationOwner(snapshot, item.actor));
    const ownCeremony = [snapshot.pendingDeclaration, snapshot.declarationResult]
      .some(item => item?.intentId === retry.intentId && declarationOwner(snapshot, item.actor));
    if (ownReview || ownCeremony || snapshot.completedDeclarationIntents?.includes(retry.intentId)) {
      try { sessionStorage.removeItem(key); } catch { /* Authoritative state still clears the in-memory retry. */ }
      submitted.current = null; setRetry(null); setChoosing(false); setTarget(''); setText('');
    }
  }, [snapshot, retry, key]);
  function submit(intent?: Retry) {
    if (blocked) return;
    const value = intent ?? submitted.current;
    if (!value || (submitted.current && value.intentId !== submitted.current.intentId)) return;
    if (value.type !== 'statement' && !value.id) return;
    submitted.current = value;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Retry remains available for this mounted view. */ }
    setRetry(value);
    send(value.type === 'statement'
      ? { type: 'publicClaim', text: value.text, intentId: value.intentId }
      : { type: 'slayerClaim', id: value.id, intentId: value.intentId });
  }
  return <div className="game-panel-body game-stack"><h3>公开声明</h3>
    <p className="muted">猎手声明与文字声明共用每日一次机会，提交即消耗。说书人允许后才会向全体公开，拦截后不返还机会。</p>
    {consumed && <p className="game-callout" role="status">今日公开声明机会已使用，明天可再次提交。</p>}
    {retry ? <><p role="status">这次声明等待服务器确认。重连后可用同一声明继续，不会重复提交。</p><button className="button button--primary" disabled={blocked} onClick={() => submit()}>重试同一声明</button></> : !choosing ?
      <button className="button button--primary" disabled={blocked} onClick={() => setChoosing(true)}>以猎手身份发动声明</button> : <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={claimTargets} selected={targetName ? [target] : []} label="猎手声明目标" disabled={blocked} onChange={ids => setTarget(ids[0] ?? '')} />
        {targetName && <p role="status">将提交你对 {targetName.number}号 {targetName.name} 使用猎手能力的声明，等待说书人审核。</p>}
        <div className="button-row"><button className="button button--primary" disabled={blocked || !targetName} onClick={() => { if (targetName) submit({ type: 'slayer', id: target, intentId: crypto.randomUUID(), day: snapshot.round }); }}>确认公开声明</button><button className="button button--secondary" onClick={() => { setChoosing(false); setTarget(''); }}>取消</button></div>
      </>}
    <Field label="声明内容"><textarea value={text} maxLength={500} disabled={blocked || !!retry} onChange={event => setText(event.target.value)} /></Field>
    <button className="button button--secondary" disabled={blocked || !!retry || !snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive || !text.trim()}
      onClick={() => { if (text.trim() && !submitted.current) submit({ type: 'statement', text: text.trim(), intentId: crypto.randomUUID(), day: snapshot.round }); }}>发表声明</button>
  </div>;
}
