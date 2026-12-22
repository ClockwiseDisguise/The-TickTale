import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import './selection-rail.css';

function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const index = tabs.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
  tabs[next]?.focus();
  tabs[next]?.click();
}

export function VerticalTabList({ label, className, indicatorClassName, activeKey, children }: {
  label: string; className: string; indicatorClassName: string; activeKey: string; children: ReactNode;
}) {
  return <div className={className} role="tablist" aria-label={label} aria-orientation="vertical" onKeyDown={navigateTabs}>
    <SelectionRail activeKey={activeKey} selector={'[role="tab"][aria-selected="true"]'} className={indicatorClassName} />
    {children}
  </div>;
}

/** Mount directly inside the positioned, optionally scrollable selection list. */
export function SelectionRail({ activeKey, selector, className = '' }: {
  activeKey: string; selector: string; className?: string;
}) {
  const indicator = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const marker = indicator.current;
    const root = marker?.parentElement;
    if (!marker || !root) return;
    let frame: number | undefined;
    const measure = () => {
      const bounds = root.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
      if (!bounds?.height) {
        marker.style.opacity = '0';
        delete marker.dataset.ready;
        if (frame !== undefined) window.cancelAnimationFrame(frame);
        return;
      }
      const container = root.getBoundingClientRect();
      const x = bounds.left - container.left - root.clientLeft + root.scrollLeft;
      const y = bounds.top - container.top - root.clientTop + root.scrollTop + 6;
      marker.style.height = `${Math.max(0, bounds.height - 12)}px`;
      marker.style.transform = `translate(${x}px, ${y}px)`;
      marker.style.opacity = '1';
      if (!marker.dataset.ready) {
        if (frame !== undefined) window.cancelAnimationFrame(frame);
        frame = window.requestAnimationFrame(() => { marker.dataset.ready = 'true'; frame = undefined; });
      }
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    const refresh = () => {
      root.querySelectorAll('button').forEach(button => observer?.observe(button));
      measure();
    };
    observer?.observe(root);
    refresh();
    const children = typeof MutationObserver !== 'undefined' ? new MutationObserver(refresh) : null;
    children?.observe(root, { childList: true, subtree: true });
    document.fonts?.addEventListener('loadingdone', measure);
    root.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      observer?.disconnect(); children?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
      root.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [activeKey, selector]);
  return <span ref={indicator} className={`selection-rail ${className}`} aria-hidden="true" />;
}
