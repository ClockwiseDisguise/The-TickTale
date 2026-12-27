import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import { prefersReducedMotion } from './motionPreference';

/** Preserve the current reading position when a shorter/loading tab replaces a panel. */
export function preservePanelViewport(panel: HTMLElement | null) {
  if (panel) panel.style.minHeight = `${Math.ceil(Math.max(0, window.innerHeight - panel.getBoundingClientRect().top))}px`;
}

/** Keep fractional grid tracks, safe-area padding and scrolled lists in the same coordinates. */
export function positionTabIndicator(root: HTMLElement, active: HTMLElement, marker: HTMLElement) {
  const bounds = active.getBoundingClientRect();
  const start = bounds.left - root.getBoundingClientRect().left - root.clientLeft + root.scrollLeft;
  // Deep links should open on the selected tab without sliding in from the first one.
  marker.style.transition = marker.style.transform ? '' : 'none';
  marker.style.width = `${bounds.width}px`;
  marker.style.transform = `translateX(${start}px)`;
  marker.style.opacity = '1';
  return { start, end: start + bounds.width, width: bounds.width };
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
      // 选择期间当前页签可能被锁定，重新测量后仍应能用键盘进入可用的页签。
      const fallback = active.matches(':disabled') ? root.querySelector('[role="tab"]:not(:disabled)') : null;
      root.querySelectorAll<HTMLElement>('[role="tab"]').forEach(tab => { tab.tabIndex = tab === active || tab === fallback ? 0 : -1; });
      // A hidden room panel gets measured by ResizeObserver when it reappears.
      if (!marker.offsetParent) return;
      const { start, end, width } = positionTabIndicator(root, active, marker);
      if (root.scrollWidth <= root.clientWidth + 1) return;
      if (start >= root.scrollLeft - 1 && end <= root.scrollLeft + root.clientWidth + 1) return;
      const reduced = prefersReducedMotion();
      root.scrollTo({ left: Math.max(0, start - (root.clientWidth - width) / 2), behavior: reduced ? 'auto' : 'smooth' });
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
export function usePanelMotion(ref: RefObject<HTMLElement | null>, activeKey: string | null) {
  const previous = useRef(activeKey);
  useLayoutEffect(() => {
    if (previous.current === activeKey) return;
    previous.current = activeKey;
    const element = ref.current;
    if (activeKey === null || !element?.animate || prefersReducedMotion()) return;
    const animations = Array.from(element.children)
      .filter(child => !child.hasAttribute('hidden'))
      .map(child => child.animate([{ opacity: .65 }, { opacity: 1 }], {
        duration: 210, easing: 'cubic-bezier(.16, 1, .3, 1)',
      }));
    return () => animations.forEach(animation => animation.cancel());
  }, [activeKey, ref]);
}
