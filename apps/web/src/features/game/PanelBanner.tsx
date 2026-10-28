import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

/** Shared drawer overlay: selection prompts and announcements occupy no layout space. */
export function PanelBanner({ title, detail, actionLabel, actionIcon, onAction, contentRef, measurementKey, label, exiting = false, onExited }: {
  title: string; detail?: ReactNode; actionLabel: string; actionIcon?: ReactNode; onAction(): void;
  contentRef: RefObject<HTMLDivElement | null>; measurementKey?: string; label?: string; exiting?: boolean; onExited?(): void;
}) {
  const [height, setHeight] = useState(76);
  const exitCallback = useRef(onExited);
  exitCallback.current = onExited;
  useLayoutEffect(() => {
    let observer: ResizeObserver | undefined;
    const observe = () => {
      const content = contentRef.current;
      const heading = content?.querySelector<HTMLElement>('.table-status, .script-info__heading');
      if (!content || !heading) return;
      const measure = () => setHeight(Math.max(76, Math.ceil(heading.getBoundingClientRect().bottom - content.getBoundingClientRect().top + content.scrollTop + 2)));
      measure();
      observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
      observer?.observe(content); observer?.observe(heading);
    };
    // The content is a later sibling: its ref attaches after this first layout effect.
    const frame = contentRef.current ? undefined : requestAnimationFrame(observe);
    if (frame === undefined) observe();
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [contentRef, measurementKey]);
  useEffect(() => {
    if (!exiting) return;
    const timer = setTimeout(() => exitCallback.current?.(), window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
    return () => clearTimeout(timer);
  }, [exiting]);
  return <div className={`selection-banner${exiting ? ' selection-banner--exiting' : ''}`} role="status" aria-label={label} aria-hidden={exiting || undefined} style={{ minHeight: height }} onAnimationEnd={event => { if (exiting && event.target === event.currentTarget) exitCallback.current?.(); }}>
    <span><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
    <button className="button button--ghost" disabled={exiting} tabIndex={exiting ? -1 : undefined} onClick={onAction}>{actionIcon}{actionLabel}</button>
  </div>;
}
