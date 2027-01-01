import { useCopy } from '../../shared/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { TourPanel } from './TourStage';
import { prefersReducedMotion } from '../../shared/motionPreference';

export interface Spot {
  id: string;
  /** 挖孔目标：座位区、右侧面板的 data-tour 值，或页签条本身。 */
  target: 'seats' | TourPanel | 'tabs';
  /** 聚焦该点时右侧舞台展示的面板。 */
  panel: TourPanel;
  title: string;
  body: string;
}

interface Rect { left: number; top: number; width: number; height: number }

const HOLE_PADDING = 8;
const CALLOUT_WIDTH = 320;
const SHEET_QUERY = '(max-width: 900px)';

/**
 * 聚焦式指引：按 data-tour 找到舞台元素，挖孔 + 浮动说明卡。
 * 舞台本身是 inert 的，Tab 只会落在说明卡里。
 */
export function Spotlight({ rootRef, spots, index, onIndex, onNextStep, onPrevStep, onSkip }: {
  rootRef: RefObject<HTMLElement | null>;
  spots: readonly Spot[];
  index: number;
  onIndex(index: number): void;
  onNextStep(): void;
  onPrevStep(): void;
  /** 不传时不显示跳过入口，Esc 也不生效。 */
  onSkip?: () => void;
}) {
  const { tour } = useCopy();
  const spot = spots[index];
  const [hole, setHole] = useState<Rect | null>(null);
  const [sheet, setSheet] = useState(false);
  const [placement, setPlacement] = useState({ left: 0, top: 0 });
  const callout = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root || !spot) return;
    const target = root.querySelector<HTMLElement>(`[data-tour="${spot.target}"]`);
    const bounds = target?.getBoundingClientRect();
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia(SHEET_QUERY).matches;
    setSheet(narrow);
    if (!bounds || bounds.width < 8 || bounds.height < 8) { setHole(null); return; }
    const next = {
      left: Math.max(0, bounds.left - HOLE_PADDING),
      top: Math.max(0, bounds.top - HOLE_PADDING),
      width: Math.min(window.innerWidth, bounds.right + HOLE_PADDING) - Math.max(0, bounds.left - HOLE_PADDING),
      height: Math.min(window.innerHeight, bounds.bottom + HOLE_PADDING) - Math.max(0, bounds.top - HOLE_PADDING),
    };
    setHole(next);
    if (narrow) return;
    const calloutHeight = callout.current?.offsetHeight || 220;
    const right = next.left + next.width + 16;
    const left = right + CALLOUT_WIDTH <= window.innerWidth - 12 ? right : next.left - CALLOUT_WIDTH - 16;
    const clamped = Math.max(12, Math.min(left, window.innerWidth - CALLOUT_WIDTH - 12));
    const vertical = Math.max(12, Math.min(next.top, window.innerHeight - calloutHeight - 12));
    setPlacement({ left: clamped, top: vertical });
  }, [rootRef, spot]);

  // 必须在被动 effect 里读 ref：布局 effect 阶段祖先容器的 ref 尚未挂载。
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !spot) return;
    const target = root.querySelector<HTMLElement>(`[data-tour="${spot.target}"]`);
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia(SHEET_QUERY).matches;
    target?.scrollIntoView({ block: narrow ? 'start' : 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    measure();
    const frame = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(frame);
  }, [measure, rootRef, spot]);

  useEffect(() => {
    const root = rootRef.current;
    const target = root?.querySelector<HTMLElement>(`[data-tour="${spot?.target}"]`);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
    if (root) observer?.observe(root);
    if (target) observer?.observe(target);
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
    };
  }, [measure, rootRef, spot]);

  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [index]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (document.querySelector('dialog[open]')) return;
      if (event.key === 'ArrowRight') { event.preventDefault(); if (index < spots.length - 1) onIndex(index + 1); else onNextStep(); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); if (index > 0) onIndex(index - 1); else onPrevStep(); }
      else if (event.key === 'Escape' && onSkip) { event.preventDefault(); onSkip(); }
    }
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [index, spots.length, onIndex, onNextStep, onPrevStep, onSkip]);

  if (!spot) return null;

  // 浮层挂到 body：步骤容器的入场动画会留下 identity transform，
  // 让内部 fixed 元素相对滚动容器定位，挖孔与说明卡会随滚动错位。
  return createPortal(<>
    <div className="spotlight__hole" data-visible={hole ? 'true' : 'false'} aria-hidden="true"
      style={hole ? { left: hole.left, top: hole.top, width: hole.width, height: hole.height } : undefined} />
    <div ref={callout} className={`spotlight__callout${sheet ? ' spotlight__callout--sheet' : ''}`}
      style={sheet ? undefined : { left: placement.left, top: placement.top }}
      role="dialog" aria-modal="false" aria-labelledby="spotlight-title">
      <header className="spotlight__heading">
        <span className="spotlight__step">{tour.spotStep(index + 1, spots.length)}</span>
        <div className="spotlight__dots" role="group" aria-label={tour.spotProgress}>
          {spots.map((item, dot) => <button key={item.id} type="button" aria-label={tour.spotLabel(dot + 1, item.title)}
            aria-current={dot === index} className={dot === index ? 'is-active' : ''} onClick={() => onIndex(dot)} />)}
        </div>
      </header>
      <h3 id="spotlight-title" ref={title} tabIndex={-1}>{spot.title}</h3>
      <p className="spotlight__body">{spot.body}</p>
      <div className="spotlight__actions">
        {onSkip && <button type="button" className="button button--ghost button--small" onClick={onSkip}>{tour.skip}</button>}
        <div className="spotlight__nav">
          <button type="button" className="button button--secondary button--small" onClick={() => index > 0 ? onIndex(index - 1) : onPrevStep()}>{tour.prev}</button>
          <button type="button" className="button button--primary button--small" onClick={() => index < spots.length - 1 ? onIndex(index + 1) : onNextStep()}>{tour.next}</button>
        </div>
      </div>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{tour.spotStatus(index + 1, spot.title)}</p>
  </>, document.body);
}
