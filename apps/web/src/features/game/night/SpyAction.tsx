import { BookOpen, EyeOff } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../ActionCard';
import { Clock, RoleIcon } from '../StaticPanels';
import { roleById } from '../catalog';

export function canViewGrimoire(snapshot: RoomSnapshot, now: number) {
  return snapshot.viewer === 'player' && snapshot.phase === 'night' && !!snapshot.grimoire &&
    snapshot.myAction?.id === snapshot.grimoire.actionId && snapshot.myAction.stage === 'information' &&
    (snapshot.paused || snapshot.grimoire.expiresAt > now);
}

export interface SpyViewControl { open: boolean; toggle(): void }
export function SpyControls({ snapshot, now, control }: { snapshot: RoomSnapshot; now: number; control?: SpyViewControl }) {
  const available = canViewGrimoire(snapshot, now);
  const open = available && !!control?.open;
  return <div className="game-stack spy-controls">
    <button className="button button--secondary button--wide" aria-pressed={open} disabled={!available || (!open && snapshot.paused) || !control} onClick={control?.toggle}>
      {open ? <EyeOff size={18} /> : <BookOpen size={18} />}{open ? '收起魔典' : '查看魔典'}
    </button>
    <p className="muted" role="status">{available ? '可切换左侧座位视角；收起魔典不会暂停倒计时。' : snapshot.myAction?.roleId === 'Spy' && snapshot.myAction.stage === 'decision' ? '等待说书人批准查看魔典。' : '当前不可查看魔典，等待下一次批准。'}</p>
  </div>;
}

export function SpyAction({ action, snapshot, host, send, now }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; send: SendCommand; now: number }) {
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  return <section className="action-card game-stack">
    {host && <div className="section-heading"><h3>间谍 · {actor?.name}</h3><RoleIcon role={roleById('Spy')} size={44} /></div>}
    {action.stage === 'decision' ? host ? <>
      <p>批准后，间谍可限时查看魔典，并获得截至此刻的本轮全局日志。</p>
      <button className="button button--primary button--wide" disabled={snapshot.paused} onClick={() => send({ type: 'resolve', actionId: action.id })}><BookOpen size={18} />批准查看魔典</button>
    </> : <p className="muted">轮到你行动了。说书人批准后可查看魔典。</p> : <>
      <Clock deadline={action.deadline} now={now} paused={snapshot.paused} label="魔典查看剩余" />
      <p className="muted">{host ? '间谍已获准查看魔典。时间结束后自动收回权限。' : '本轮全局日志已更新，可在「全局日志」中查看。'}</p>
      {host && <button className="button button--ghost" disabled={snapshot.paused} onClick={() => send({ type: 'ack', actionId: action.id })}>结束查看</button>}
    </>}
  </section>;
}
