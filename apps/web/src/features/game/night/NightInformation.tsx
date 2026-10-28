import { useState } from 'react';
import { Modal } from '../../../shared/ui';
import { roleById } from '../catalog';
import type { Seat } from '../model';
import type { NightInformation } from './types';
import { CharacterToken, PlayerToken, ValueToken } from './InformationTokens';

export function ReceivedNightInformation({ information, seats }: { information: NightInformation[]; seats: Seat[] }) {
  if (!information.length) return null;
  return <section className="game-section night-information" id="night-information" aria-label="收到的信息" tabIndex={-1}><h3>收到的信息</h3>{[...information].reverse().map(info => <article className="night-information__receipt" key={info.id}>
    <p className="muted">第 {info.round} 夜 · {info.sourceLabel ?? roleById(info.sourceRoleId)?.name}</p>
    {!info.empty && (info.playerIds.length > 0 || info.roleId || info.roleIds?.length || info.value !== undefined) && <div className="information-tokens" style={{ gridTemplateColumns: `repeat(${Math.min(3, info.playerIds.length + (info.roleId ? 1 : 0) + (info.roleIds?.length ?? 0) + (info.value !== undefined ? 1 : 0)) || 1}, minmax(0, 1fr))` }}>{info.playerIds.map(id => { const seat = seats.find(item => item.id === id); return <div className="information-slot" key={id}><PlayerToken seat={seat} /><span>{seat ? `${seat.number}号 · ${seat.name}` : '玩家'}</span></div>; })}{[...(info.roleId ? [info.roleId] : []), ...(info.roleIds ?? [])].map(roleId => <div className="information-slot" key={roleId}><CharacterToken roleId={roleId} /><span>{roleById(roleId)?.name}</span></div>)}{info.value !== undefined && <div className="information-slot"><ValueToken value={info.value} /></div>}</div>}
    <p className="information-result">{info.text}</p>
  </article>)}</section>;
}

export function NightInformationNotice({ information, storageKey, blocked, onView }: { information: NightInformation[]; storageKey: string; blocked: boolean; onView(): void }) {
  const [seen, setSeen] = useState<string[]>(() => {
    try { const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]'); return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []; } catch { return []; }
  });
  const pending = information.find(info => !seen.includes(info.id));
  if (!pending || blocked) return null;
  function dismiss() {
    const next = [...seen, pending!.id]; setSeen(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* In-memory acknowledgement remains available. */ }
  }
  return <Modal title="您已获得信息" onClose={dismiss} footer={<button className="button button--primary" onClick={() => { dismiss(); onView(); }}>去查看</button>}><p>说书人已向您发送夜晚信息，请前往「我的角色」查看。</p></Modal>;
}
