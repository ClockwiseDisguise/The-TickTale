import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';

/** Preserve the current reading position when a shorter/loading tab replaces a panel. */
export function preservePanelViewport(panel: HTMLElement | null) {
  if (panel) panel.style.minHeight = `${Math.ceil(Math.max(0, window.innerHeight - panel.getBoundingClientRect().top))}px`;
}

/** The indicator moves independently; panels and their in-progress state stay mounted. */
export function MotionTabs({ activeKey, label, className = '', style, children }: {
  activeKey: string; label: string; className?: string; style?: CSSProperties; children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = list.current;
    const marker = indicator.current;
    if (!root || !marker) return;
    const measure = () => {
      const active = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!active) { marker.style.opacity = '0'; return; }
      marker.style.width = `${active.offsetWidth}px`;
      marker.style.transform = `translateX(${active.offsetLeft}px)`;
      marker.style.opacity = '1';
      root.querySelectorAll<HTMLElement>('[role="tab"]').forEach(tab => { tab.tabIndex = tab === active ? 0 : -1; });
      if (root.scrollWidth <= root.clientWidth + 1) return;
      const start = active.offsetLeft;
      const end = start + active.offsetWidth;
      if (start >= root.scrollLeft && end <= root.scrollLeft + root.clientWidth) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      root.scrollTo({ left: Math.max(0, start - (root.clientWidth - active.offsetWidth) / 2), behavior: reduced ? 'auto' : 'smooth' });
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    root.querySelectorAll('[role="tab"]').forEach(tab => observer?.observe(tab));
    document.fonts?.addEventListener('loadingdone', measure);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); document.fonts?.removeEventListener('loadingdone', measure); window.removeEventListener('resize', measure); };
  }, [activeKey]);
  return <div ref={list} className={`motion-tabs ${className}`} style={style} role="tablist" aria-label={label}
    onKeyDown={event => {
      if (event.defaultPrevented || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'));
      const current = buttons.indexOf(event.target as HTMLButtonElement);
      if (current < 0 || !buttons.length) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus({ preventScroll: true });
      buttons[next]?.click();
    }}>
    <span ref={indicator} className="tab-indicator" aria-hidden="true" />{children}
  </div>;
}

/** Keep the panel's surface opaque; only its live contents fade in before paint. */
export function usePanelMotion(ref: RefObject<HTMLElement | null>, activeKey: string) {
  const previous = useRef(activeKey);
  useLayoutEffect(() => {
    if (previous.current === activeKey) return;
    previous.current = activeKey;
    const element = ref.current;
    if (!element?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const dramatic = document.documentElement.dataset.motion === 'dramatic';
    const keyframes = dramatic
      ? [{ opacity: .65, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }]
      : [{ opacity: .65 }, { opacity: 1 }];
    const animations = Array.from(element.children, child => child.animate(keyframes, {
      duration: dramatic ? 240 : 180, easing: 'cubic-bezier(.16, 1, .3, 1)',
    }));
    return () => animations.forEach(animation => animation.cancel());
  }, [activeKey, ref]);
}
