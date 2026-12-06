import { useEffect, useState } from 'react';
import { remoteWriteBlocked, type Command } from '../model';
import type { PanelProps } from '../panels/types';

type Visit = { type: 'privateVisit'; key: 'artist' | 'savant' | 'fisherman'; text?: string; intentId: string };
function cached(key: string): Visit | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    return value?.type === 'privateVisit' && ['artist','savant','fisherman'].includes(value.key) && typeof value.intentId === 'string' ? value : undefined;
  } catch { return undefined; }
}
export function PrivateVisit({ snapshot, send }: Pick<PanelProps, 'snapshot' | 'send'>) {
  const storageKey = `private-visit:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.selfSeatId}:${snapshot.round}:${snapshot.dayAbilities?.[0]?.epoch ?? 'initial'}`;
  const [retry, setRetry] = useState<Visit | undefined>(() => cached(storageKey));
  const [question, setQuestion] = useState('');
  const role = snapshot.myRole?.abilityRoleId ?? snapshot.myRole?.roleId;
  const type = role === 'Artist' ? 'artist' : role === 'Savant' ? 'savant' : role === 'Fisherman' ? 'fisherman' : undefined;
  const meta = snapshot.dayAbilities?.find(ability=>ability.role===type);
  const seat = snapshot.seats.find(value => value.id === snapshot.selfSeatId);
  const receipts = snapshot.journal.filter(entry => entry.event.type === 'information.received');
  const used = meta ? meta.remaining <= 0 : type === 'artist' ? receipts.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'artistAnswer')
    : type === 'fisherman' ? receipts.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'fishermanAdvice') : receipts.some(entry => entry.day === snapshot.round && entry.event.type === 'information.received' && entry.event.actualMessage.type === 'savantStatements');
  useEffect(() => { if (used && retry) { setRetry(undefined); try { sessionStorage.removeItem(storageKey); } catch { /* In-memory state still follows the receipt. */ } } }, [used, retry, storageKey]);
  if (!type || snapshot.viewer !== 'player' || snapshot.phase !== 'day' || !seat?.alive) return null;
  const blocked = remoteWriteBlocked(snapshot) || ['accepting','debate','vote'].includes(snapshot.dayStage) || used;
  const copy = type === 'artist' ? {
    prompt:'请输入一个要私下询问说书人的是非问题：', submit:'确认选择',
    submitted:'你本次提交的问题是：', summary:retry?.text ?? '', waiting:'等待说书人回答本次问题。',
  } : type === 'fisherman' ? {
    prompt:'你可以请求一条有助本阵营获胜的建议：', submit:'请求建议',
    submitted:'你今天请求了说书人的建议：', summary:'建议请求已提交', waiting:'等待说书人提供建议。',
  } : {
    prompt:'你可以私下向说书人获取两条信息：', submit:'确认选择',
    submitted:'你本次选择了向说书人获取两条信息。', summary:'两条信息的请求已提交', waiting:'等待说书人提供两条信息。',
  };
  const submit = (visit: Visit) => {
    if (blocked) return;
    if (!send(visit as Command)) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(visit)); } catch { /* A mounted view still retains the stable intent. */ }
    setRetry(visit);
  };
  return <section className="game-panel-body game-stack"><h3>{type === 'artist' ? '艺术家私访' : type === 'fisherman' ? '渔夫私访' : '博学者私访'}</h3>
    <p className="muted">问题与答复仅本人和说书人可见。</p>
    <p>{type === 'savant' ? '今日可用次数' : '本局可用次数'}：{meta?.remaining ?? (used ? 0 : 1)}</p>
    {used ? <p role="status">{type === 'artist' ? '本局已获得艺术家回答。' : type === 'fisherman' ? '本局已获得渔夫建议。' : '今天已获得博学者信息。'}</p> : retry ? <>
      <p>{copy.submitted}</p><p>{copy.summary}</p><p className="muted">{copy.waiting}</p>
      <p role="status">内容已提交</p><button className="button button--secondary" disabled={blocked} onClick={() => submit(retry)}>重新提交</button></> : <>
      <p>{copy.prompt}</p>
      {type === 'artist' && <label className="game-field"><span>艺术家的问题</span><textarea rows={3} maxLength={4096} value={question} disabled={blocked} onChange={event => setQuestion(event.target.value)} /></label>}
      <button className="button button--primary" disabled={blocked || (type === 'artist' && !question.trim())} onClick={() => submit({ type: 'privateVisit', key: type, ...(type === 'artist' ? { text: question.trim() } : {}), intentId: crypto.randomUUID() })}>{copy.submit}</button>
    </>}
  </section>;
}
