import { useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import { roleById } from '../../../shared/roles/catalog';
import type { Seat } from '../model';
import type { NightInformation } from './types';
import { CharacterToken, PlayerToken } from '../selection/SelectionTokens';

function ValueToken({ value }: { value: number | boolean }) {
  return <span className="information-token information-token--value game-seat" aria-hidden="true">{typeof value === 'boolean' ? value ? '是' : '否' : value}</span>;
}

export function ReceivedNightInformation({ information, seats }: { information: NightInformation[]; seats: Seat[] }) {
  if (!information.length) return null;
  return <section className="game-section night-information" aria-label="收到的信息" tabIndex={-1}><h3>收到的信息</h3>{[...information].reverse().map(info => <article className="night-information__receipt" key={info.id}>
    <p className="muted">{info.phaseLabel ?? `第 ${info.round} 夜`} · {info.sourceLabel ?? roleById(info.sourceRoleId)?.name ?? info.sourceRoleId}</p>
    <InformationContent info={info} seats={seats} />
  </article>)}</section>;
}

/** 决策预览与玩家回执共用同一份分组信息，避免头像、阵营和伪装混排。 */
export function InformationContent({ info, seats }: { info: NightInformation; seats: Seat[] }) {
  const player = (id: string) => {
    const seat = seats.find(item => item.id === id);
    return <div className="information-slot" key={id}><PlayerToken seat={seat} showRevealedRole={false} /><span>{seat ? `${seat.number}号 · ${seat.name}` : `${id}号`}</span></div>;
  };
  return <>
    {info.recognition && <div className="game-stack">{[
      { label: '恶魔', ids: info.recognition.demonId ? [info.recognition.demonId] : [] },
      { label: '爪牙', ids: info.recognition.minionIds },
    ].map(group => <section key={group.label} aria-label={group.label}><h4>{group.label}</h4>{group.ids.length ? <div className="information-tokens">{group.ids.map(player)}</div> : <p className="muted">无</p>}</section>)}</div>}
    {!info.empty && (info.playerIds.length > 0 || info.roleId || info.roleIds?.length || info.value !== undefined) && <>
      {!!info.roleIds?.length && <h4>伪装角色</h4>}
      <div className="information-tokens" style={{ gridTemplateColumns: `repeat(${Math.min(3, info.playerIds.length + (info.roleId ? 1 : 0) + (info.roleIds?.length ?? 0) + (info.value !== undefined ? 1 : 0)) || 1}, minmax(0, 1fr))` }}>
        {info.playerIds.map(player)}
        {[...(info.roleId ? [info.roleId] : []), ...(info.roleIds ?? [])].map(roleId => <div className="information-slot" key={roleId}><CharacterToken roleId={roleId} /><span>{roleById(roleId)?.name}</span></div>)}
        {info.value !== undefined && <div className="information-slot"><ValueToken value={info.value} /></div>}
      </div>
    </>}
    {info.text && !info.recognition && <p className="information-result">{info.text}</p>}
  </>;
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
  const identity = pending.messageType === 'identity';
  const roleName = roleById(pending.roleId)?.name ?? pending.roleId;
  const message = identity
    ? `${roleName ? `您的角色是${roleName}` : '您的角色已分发'}，请前往「我的角色」查看角色详情。`
    : '说书人已向您发送夜晚信息，请前往「我的角色」查看。';
  return <Modal title={identity ? '角色已分发' : '您已获得信息'} onClose={dismiss} footer={<button className="button button--primary" onClick={() => { dismiss(); onView(); }}>去查看</button>}><p>{message}</p></Modal>;
}
