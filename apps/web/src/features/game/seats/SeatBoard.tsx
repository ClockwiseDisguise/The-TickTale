import { useCopy } from '../../../shared/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { circularSeatLayout } from './seatLayout';
import { squareTableLayout } from './squareTable';
import { seatListActive, type SeatView } from './seatView';

export function useSeatView(count: number) {
  const [view, setView] = useState<SeatView | null>(null);
  const defaultList = seatListActive(null, count);
  // 只有人数跨过默认桌型的分界时，才清除之前手动选择的桌型。
  useLayoutEffect(() => { setView(null); }, [defaultList]);
  return [view, setView] as const;
}

export function useSeatBoard(count: number, compact?: boolean, square = false) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [availableSize, setAvailableSize] = useState({ width: 600, height: 600 });
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect;
      if (!bounds || bounds.width <= 0) return;
      // 列表网格由内容撑高，该高度不是圆桌画布，切换回圆桌时沿用此前的圆桌高度。
      const ring = viewport.firstElementChild;
      const listGrid = ring instanceof HTMLElement && getComputedStyle(ring).display === 'grid';
      setAvailableSize(current => {
        const height = !listGrid && bounds.height > 0 ? bounds.height : current.height;
        return current.width === bounds.width && current.height === height ? current : { width: bounds.width, height };
      });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => square
    ? squareTableLayout(count, availableSize.width, availableSize.height)
    : circularSeatLayout(count, availableSize.width, availableSize.height, compact),
  [count, availableSize.width, availableSize.height, compact, square]);
  const ringStyle = { width: layout.width, height: layout.height, '--seat-size': `${layout.seatSize}px`, '--seat-label-width': `${layout.labelWidth}px`, '--seat-label-height': `${layout.labelHeight}px`, '--seat-name-font': `${layout.nameFont}px`, '--seat-role-font': `${layout.roleFont}px`, '--seat-name-line': `${layout.dense ? layout.labelHeight / 2 : 22}px`, '--seat-role-line': `${layout.dense ? layout.labelHeight / 2 : 20}px` } as CSSProperties;
  return { viewportRef, layout, ringStyle };
}

export function SeatViewToggle({ list, listLabel = '列表', onChange }: { list: boolean; listLabel?: string; onChange(view: SeatView): void }) {
  const { t } = useCopy();
  return <div className="table-quick-view" role="group" aria-label={t('座位布局快捷切换')}>
    <button type="button" aria-pressed={!list} onClick={() => onChange('circle')}>{t('圆桌')}</button>
    <button type="button" aria-pressed={list} onClick={() => onChange('list')}>{listLabel}</button>
  </div>;
}

export function SeatNumbers({ numbers, layout, travelers }: {
  numbers: number[]; layout: ReturnType<typeof circularSeatLayout>; travelers?: ReadonlySet<number>;
}) {
  return numbers.map((number, index) => {
    const { numberX, numberY } = layout.positions[index]!;
    return <span key={number} className="seat-ring__number" aria-hidden="true"
      data-visitor={travelers?.has(number) || undefined}
      style={{ left: numberX, top: numberY, fontSize: layout.numberFont }}>{number}</span>;
  });
}

export function SeatConditions({ poisoned, drunk, madness }: { poisoned?: boolean; drunk?: boolean; madness?: string }) {
  const { t } = useCopy();
  if (!poisoned && !drunk && !madness) return null;
  return <span className="seat-status-tags">
    {poisoned && <span className="seat-status-tag seat-status-tag--poisoned" role="img" aria-label={t('中毒')} title={t('中毒')}>{t('毒')}</span>}
    {drunk && <span className="seat-status-tag" role="img" aria-label={t('醉酒')} title={t('醉酒')}>{t('醉')}</span>}
    {madness && <span className="seat-status-tag" role="img" aria-label={`疯狂：${madness}`} title={`疯狂：${madness}`}>{t('疯')}</span>}
  </span>;
}
