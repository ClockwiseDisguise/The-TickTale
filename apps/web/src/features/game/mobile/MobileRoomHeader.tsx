import { useCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { AccountMenu, type AccountMenuProps } from '../../../app/shell/AppHeader';
import type { RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import { phaseDeadline } from '../room/phaseLabel';
import { RoomPhaseBadge } from '../room/RoomPhaseBadge';

export function MobileRoomHeader({ title, customTitle, snapshot, now, control, details, settings, account, onLeave, blocked, hideClock }: {
  title: string; customTitle?: ReactNode; snapshot: RoomSnapshot; now: RoomTime; control?: ReactNode; details: ReactNode; settings: ReactNode;
  account?: AccountMenuProps; onLeave(): void; blocked: boolean;
  hideClock?: boolean;
}) {
  const { t } = useCopy();
  const info = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const disconnected = snapshot.network.connection !== 'connected';
  const deadline = phaseDeadline(snapshot);
  const offline = disconnected && <i role="status" aria-label={t('服务器连接未就绪')} className="mobile-room-header__offline" />;
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (info.current?.open && !info.current.contains(event.target as Node)) info.current.open = false;
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  return <header className="mobile-room-header" inert={blocked}>
    <div className="mobile-room-header__identity">
      {control ?? <button type="button" className="icon-button mobile-room-header__back back-button" aria-label={t('返回大厅')} onClick={onLeave}><ArrowLeft size={19} /></button>}
      {customTitle ? <div className="mobile-room-header__info">{customTitle}{offline}</div>
      : <details ref={info} className="mobile-room-header__info" onKeyDown={event => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.stopPropagation();
        event.currentTarget.open = false;
        summary.current?.focus();
      }}>
        <summary ref={summary} title={title}>
          <h1>{title}</h1>
          {offline}
        </summary>
        <div className="mobile-room-header__popover">{details}</div>
      </details>}
      <RoomPhaseBadge snapshot={snapshot}>
        {!hideClock && snapshot.phase !== 'finished' && !snapshot.manualProgression && (deadline !== undefined || snapshot.paused || disconnected) && <Clock compact deadline={deadline} now={now} paused={snapshot.paused} disconnected={disconnected} />}
      </RoomPhaseBadge>
    </div>
    {settings}
    {account && <AccountMenu {...account} compact />}
  </header>;
}
