import { useEffect, useState } from 'react';
import { Field } from '../../shared/ui';
import type { PanelProps } from './GamePanels';
import { remoteWriteBlocked } from './model';

/** Only a public retry token is cached; never identity, ability uses or effects. */
export function DeclarationPanel(props: PanelProps) {
  const { snapshot } = props;
  const key = `slayer:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.selfSeatId}`;
  return <DeclarationForm key={key} {...props} storageKey={key} />;
}

function DeclarationForm({ snapshot, send, storageKey: key }: PanelProps & { storageKey: string }) {
  const [retry, setRetry] = useState<{ id: string; intentId: string } | null>(() => {
    try { const value = JSON.parse(sessionStorage.getItem(key) ?? 'null'); return typeof value?.id === 'string' && typeof value?.intentId === 'string' ? value : null; } catch { return null; }
  });
  const [choosing, setChoosing] = useState(false);
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const blocked = snapshot.phase !== 'day' || snapshot.viewer !== 'player' || !snapshot.selfSeatId || remoteWriteBlocked(snapshot) || !!snapshot.pendingDeclaration || ['accepting', 'execution', 'complete'].includes(snapshot.dayStage);
  const targetName = snapshot.seats.find(seat => seat.id === target);
  useEffect(() => {
    if (retry && (snapshot.completedDeclarationIntents?.includes(retry.intentId) || (snapshot.declarationResult?.intentId === retry.intentId && String(snapshot.declarationResult.actor) === snapshot.selfSeatId))) {
      sessionStorage.removeItem(key); setRetry(null); setChoosing(false); setTarget('');
    }
  }, [snapshot.declarationResult, snapshot.completedDeclarationIntents, retry, key, snapshot.selfSeatId]);
  const submit = (intent = retry ?? { id: target, intentId: crypto.randomUUID() }) => {
    if (!intent.id) return;
    sessionStorage.setItem(key, JSON.stringify(intent)); setRetry(intent);
    send({ type: 'slayerClaim', ...intent }, '声明已提交，等待说书人处理');
  };
  return <div className="game-panel-body game-stack"><h3>公开声明</h3>
    <p className="muted">所有已入座玩家均可声明猎手能力。声明者、目标和结果将向全体公开。</p>
    {retry ? <><p role="status">这次声明等待服务器确认。重连后可用同一声明继续，不会重复发动。</p><button className="button button--primary" disabled={blocked} onClick={() => submit()}>重试同一声明</button></> : !choosing ?
      <button className="button button--primary" disabled={blocked} onClick={() => setChoosing(true)}>以猎手身份发动声明</button> : <>
        <Field label="猎手声明目标"><select value={target} disabled={blocked} onChange={event => setTarget(event.target.value)}><option value="">请选择一名玩家</option>{snapshot.seats.filter(seat => seat.playerId).map(seat => <option key={seat.id} value={seat.id}>{seat.number}号 · {seat.name}{seat.alive ? '' : '（已死亡）'}</option>)}</select></Field>
        {targetName && <p role="status">将公开声明你对 {targetName.number}号 {targetName.name} 使用猎手能力。</p>}
        <div className="button-row"><button className="button button--primary" disabled={blocked || !target} onClick={() => submit()}>确认公开声明</button><button className="button button--secondary" onClick={() => { setChoosing(false); setTarget(''); }}>取消</button></div>
      </>}
    <Field label="声明内容"><textarea value={text} maxLength={500} onChange={event => setText(event.target.value)} /></Field>
    <button className="button button--secondary" disabled={blocked || !snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive || !text.trim()} onClick={() => send({ type: 'publicClaim', text }, '声明已记录')}>发表声明</button>
  </div>;
}
