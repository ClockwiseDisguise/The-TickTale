import { useEffect, useState } from 'react';
import { remoteWriteBlocked, type Command } from '../model';
import type { PanelProps } from '../panels/types';

type Visit = { type: 'privateVisit'; key: 'artist' | 'savant'; text?: string; intentId: string };
function cached(key: string): Visit | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    return value?.type === 'privateVisit' && ['artist','savant'].includes(value.key) && typeof value.intentId === 'string' ? value : undefined;
  } catch { return undefined; }
}
export function PrivateVisit({ snapshot, send }: Pick<PanelProps, 'snapshot' | 'send'>) {
  const storageKey = `private-visit:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.selfSeatId}:${snapshot.round}:${snapshot.dayAbilities?.[0]?.epoch ?? 'initial'}`;
  const [retry, setRetry] = useState<Visit | undefined>(() => cached(storageKey));
  const [question, setQuestion] = useState('');
  const role = snapshot.myRole?.abilityRoleId ?? snapshot.myRole?.roleId;
  const type = role === 'Artist' ? 'artist' : role === 'Savant' ? 'savant' : undefined;
  const meta = snapshot.dayAbilities?.find(ability=>ability.role===type);
  const seat = snapshot.seats.find(value => value.id === snapshot.selfSeatId);
  const receipts = snapshot.journal.filter(entry => entry.event.type === 'information.received');
  const used = meta ? meta.remaining <= 0 : type === 'artist' ? receipts.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'artistAnswer')
    : receipts.some(entry => entry.day === snapshot.round && entry.event.type === 'information.received' && entry.event.actualMessage.type === 'savantStatements');
  useEffect(() => { if (used && retry) { setRetry(undefined); try { sessionStorage.removeItem(storageKey); } catch { /* In-memory state still follows the receipt. */ } } }, [used, retry, storageKey]);
  if (!type || snapshot.viewer !== 'player' || snapshot.phase !== 'day' || !seat?.alive) return null;
  const blocked = remoteWriteBlocked(snapshot) || ['accepting','debate','vote'].includes(snapshot.dayStage) || used;
  const submit = (visit: Visit) => {
    if (blocked) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(visit)); } catch { /* A mounted view still retains the stable intent. */ }
    setRetry(visit); send(visit as Command);
  };
  return <section className="game-panel-body game-stack"><h3>{type === 'artist' ? '艺术家私访' : '博学者私访'}</h3>
    <p className="muted">问题与答复仅本人和说书人可见。</p>
    {used ? <p role="status">{type === 'artist' ? '本局已获得艺术家回答。' : '今天已获得博学者信息。'}</p> : retry ? <><p role="status">私访已提交，等待说书人回复。</p><button className="button button--secondary" disabled={blocked} onClick={() => submit(retry)}>重试同一私访</button></> : <>
      {type === 'artist' && <label className="game-field"><span>艺术家的问题</span><textarea rows={3} maxLength={4096} value={question} disabled={blocked} onChange={event => setQuestion(event.target.value)} /></label>}
      <button className="button button--primary" disabled={blocked || (type === 'artist' && !question.trim())} onClick={() => submit({ type: 'privateVisit', key: type, ...(type === 'artist' ? { text: question.trim() } : {}), intentId: crypto.randomUUID() })}>{type === 'artist' ? '私下询问说书人' : '私下询问信息'}</button>
    </>}
  </section>;
}
