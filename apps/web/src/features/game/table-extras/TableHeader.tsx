import { useCopy } from '../../../shared/i18n';
import { useEffect, type RefObject } from 'react';
import { UserRoundPlus, UserPlus } from 'lucide-react';
import { extraRoleById } from '../../../shared/roles/roomCatalog';
import { Emblem } from './RoleLibrary';
import { UndoChange } from './TablePanels';
import type { TableControls } from './useTableExtras';
import './table.css';

export function TableBadges({ controls }: { controls: TableControls }) {
  const { t } = useCopy();
  const { table, selection, busy, manager, open, manage, send } = controls;
  const shown = table.fabled.slice(0, table.fabled.length <= 3 ? 3 : 2);
  const pending = !!table.requests?.length;
  const request = !controls.manual && !manager && !controls.snapshot.selfSeatId && !!(table.canRequest || table.requested);
  if (!manager && !request && !shown.length) return null;
  return <div className="table-badges">
    {manager && !selection?.placement && <button type="button" className="table-plus" disabled={!!selection}
      aria-haspopup="dialog" onClick={manage}>
      <UserRoundPlus size={18} strokeWidth={1.8} aria-hidden="true" />{t('旅行者与传奇')}
      {pending && <i><span className="sr-only">{t('有入座申请')}</span></i>}
    </button>}
    {shown.map(id => {
      const role = extraRoleById(id);
      return <button type="button" key={id} aria-label={`查看传奇 · ${role?.name}`} title={role?.name}
        onClick={() => open({ page: 'legend', id })}><Emblem role={role} /></button>;
    })}
    {table.fabled.length > 3 && <button type="button" onClick={() => open({ page: 'all' })} aria-label="查看全部传奇">
      +{table.fabled.length - 2}
    </button>}
    {request && <button type="button" className="table-request" aria-pressed={!!table.requested}
      disabled={busy || !!selection || (!table.requested && !table.canRequest)}
      aria-label={table.requested ? '已申请成为旅行者，点击撤回申请' : '申请成为旅行者'}
      onClick={() => send({ type: 'tableAction', action: { kind: table.requested ? 'withdraw' : 'request' } })}>
      <UserPlus size={15} />{table.requested ? t('撤回申请') : '申请旅行者'}
    </button>}
  </div>;
}

export function TableFooter({ controls, viewport }: {
  controls: TableControls; viewport: RefObject<HTMLDivElement | null>;
}) {
  const { snapshot, focusSeat, selection, panel, setFocusSeat } = controls;
  const target = snapshot.seats.find(seat => seat.number === focusSeat)?.id;
  useEffect(() => {
    if (!target || selection || panel) return;
    const frame = requestAnimationFrame(() => {
      const seats = viewport.current?.querySelectorAll<HTMLElement>('[data-seat-id]');
      Array.from(seats ?? []).find(item => item.dataset.seatId === target)
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      setFocusSeat(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, selection, panel, viewport, setFocusSeat]);
  if (!controls.undo || selection || panel) return null;
  return <div className="table-result"><UndoChange controls={controls} /></div>;
}
