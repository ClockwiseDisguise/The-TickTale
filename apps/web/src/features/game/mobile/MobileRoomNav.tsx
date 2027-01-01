import { useCopy } from '../../../shared/i18n';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, CircleEllipsis, ClipboardList, Gavel, Hand, MessagesSquare, ScrollText, UserRound, Users, X } from 'lucide-react';
import { DoorClosedCog } from '../../../shared/ui/icons';
import { canEditAiSpeech, isStoryteller, type RoomSnapshot } from '../model';
import { seatListActive, type SeatView } from '../seats/seatView';

export type RoomTab = 'role' | 'decisions' | 'settings' | 'vote' | 'chat' | 'declaration' | 'logs' | 'settlement';
type Destination = RoomTab | 'table';

const labels = {
  table: '圆桌', role: '角色', decisions: '决策', settings: '设置', vote: '投票', chat: '聊天', declaration: '公开声明', logs: '日志', settlement: '结算',
};
const icons = {
  table: Users, role: UserRound, decisions: Gavel, settings: DoorClosedCog, vote: Hand, chat: MessagesSquare, declaration: ScrollText, logs: ClipboardList, settlement: BookOpen,
};

export function liveRoomTabs(snapshot: RoomSnapshot): RoomTab[] {
  if (snapshot.phase === 'setup') return ['settings', 'decisions', 'logs'];
  if (snapshot.phase === 'finished') return ['settlement', 'decisions', 'logs'];
  return ['decisions', 'vote', 'logs'];
}

function mobileRoomDestinations(snapshot: RoomSnapshot, live: boolean): { main: Destination[]; more?: RoomTab[] } {
  if (live) return { main: ['table', ...liveRoomTabs(snapshot)] };
  const host = isStoryteller(snapshot);
  if (snapshot.viewer === 'spectator') return { main: ['table', 'vote', 'chat', 'logs'] };
  if (snapshot.phase === 'finished') return { main: ['table', 'settlement', host ? 'decisions' : 'role', 'chat', 'logs'] };
  if (host) {
    if (snapshot.phase === 'setup' && !snapshot.rolesDealt) {
      return { main: ['table', 'settings', 'decisions', 'chat', 'logs'] };
    }
    return { main: ['table', 'decisions', 'vote', 'chat', 'logs'] };
  }
  if ((canEditAiSpeech(snapshot) || (snapshot.storytellerKind === 'ai' && snapshot.isRoomHost)) && snapshot.phase === 'setup') {
    return { main: ['table', 'settings', 'role', 'chat', 'logs'] };
  }
  return { main: ['table', 'role', 'vote', 'chat', 'logs'] };
}

export function MobileRoomNav({ snapshot, seatView, current, unread, locked, panelId, onSelect, onOpenJournal, live = false }: {
  live?: boolean;
  seatView: SeatView | null;
  snapshot: RoomSnapshot; current: Destination; unread: boolean; locked: boolean; panelId: string;
  onSelect(destination: Destination): void;
  onOpenJournal?(): void;
}) {
  const { t, label } = useCopy();
  const { main, more } = mobileRoomDestinations(snapshot, live);
  const [expanded, setExpanded] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetId = useId();
  const titleId = useId();
  const open = expanded && !!more?.length && !locked;
  const visibleMore = more?.includes(current as RoomTab) ? current as RoomTab : undefined;
  const activeIndex = visibleMore ? main.length : main.indexOf(current);
  useEffect(() => { setExpanded(false); }, [locked, snapshot.viewer, snapshot.phase, snapshot.storytellerKind, snapshot.isRoomHost]);

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('.mobile-room-nav__option')?.focus();
    return () => {
      if (dialog.open) dialog.close();
      triggerRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  function labelFor(destination: Destination, inMore = false) {
    if (destination === 'table' && seatListActive(seatView, snapshot.seats.length)) return t('长桌');
    if (destination === 'settings' && snapshot.storytellerKind === 'ai') return 'AI 主持';
    if (inMore && destination === 'vote') return t('提名投票');
    if (inMore && destination === 'logs') return t('全局日志');
    return label(labels[destination]);
  }
  const pending = {
    role: snapshot.phase === 'night' && !!snapshot.myAction && ['active', 'delegated'].includes(snapshot.myAction.status) && snapshot.myAction.canAnswer !== false && snapshot.myAction.decision?.canAnswer !== false,
    decisions: isStoryteller(snapshot) && (
      snapshot.queue.some(action => action.decision && ['active', 'delegated'].includes(action.status))
      || !!snapshot.pendingDeclarationReview
      || snapshot.declarationReviewDetails?.stage === 'settling'
      || !!snapshot.pendingDeclaration
    ),
    vote: snapshot.phase === 'day' && ['nominations', 'debate', 'vote'].includes(snapshot.dayStage),
    chat: unread,
  };

  return <nav aria-label={t('房间主导航')} className={`mobile-room-nav${main.length === 4 && !more ? ' mobile-room-nav--four' : ''}`}>
    {activeIndex >= 0 && <span className="mobile-room-nav__indicator" aria-hidden="true"
      style={{ transform: `translateX(${activeIndex * 100}%)` }} />}
    {main.map(destination => {
      const Icon = icons[destination];
      const attention = pending[destination as keyof typeof pending];
      const consult = destination === 'logs' ? onOpenJournal : undefined;
      return <button key={destination} id={`${panelId}-mobile-${destination}`} type="button" aria-current={current === destination ? 'page' : undefined}
        aria-controls={consult ? undefined : `${panelId}-${destination === 'table' ? 'static' : 'dynamic'}`} aria-haspopup={consult ? 'dialog' : undefined}
        disabled={locked && current !== destination && !consult}
        aria-description={attention ? destination === 'chat' ? '有未读消息' : '有待办事项' : undefined} onClick={consult ?? (() => onSelect(destination))}>
        <Icon size={20} aria-hidden="true" /><span>{labelFor(destination)}</span>{attention && <i className="mobile-room-nav__dot" aria-hidden="true" />}
      </button>;
    })}
    {more && <button ref={triggerRef} id={`${panelId}-mobile-more`} type="button" aria-expanded={open} aria-haspopup="dialog"
      aria-controls={sheetId} aria-current={visibleMore ? 'page' : undefined} disabled={locked} onClick={() => setExpanded(true)}>
      <CircleEllipsis size={20} aria-hidden="true" /><span>{visibleMore ? labelFor(visibleMore, true) : t('更多')}</span>
      {more.includes('vote') && pending.vote && <i className="mobile-room-nav__dot" aria-hidden="true" />}
    </button>}
    {open && <dialog ref={dialogRef} id={sheetId} className="mobile-room-more" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); setExpanded(false); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) setExpanded(false);
      }}>
      <div className="mobile-room-more__heading"><h2 id={titleId}>{t('更多')}</h2>
        <button type="button" className="icon-button" aria-label={t('关闭更多')} onClick={() => setExpanded(false)}><X size={19} /></button>
      </div>
      {more?.map(destination => {
        const Icon = icons[destination];
        return <button key={destination} type="button" className="mobile-room-nav__option" aria-pressed={destination === current}
          onClick={() => { setExpanded(false); onSelect(destination); }}><Icon size={19} aria-hidden="true" />{labelFor(destination, true)}</button>;
      })}
    </dialog>}
  </nav>;
}
