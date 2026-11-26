import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import './disclosure.css';

type DisclosureState = 'closed' | 'opening' | 'open' | 'closing';

/** Native activation semantics, with content kept mounted to preserve drafts. */
export function Disclosure({ title, children, className = '', headingLevel = 3, headingClassName = '', defaultOpen = false, count, revealKey, subtitle, keepOpen = false }: {
  title: string; children: ReactNode; className?: string; headingLevel?: 3 | 4;
  headingClassName?: string; defaultOpen?: boolean; count?: number; revealKey?: string; subtitle?: string; keepOpen?: boolean;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<DisclosureState>(defaultOpen || keepOpen || revealKey !== undefined ? 'open' : 'closed');
  const contentId = useId();
  const subtitleId = useId();
  const Heading = headingLevel === 4 ? 'h4' : 'h3';

  useLayoutEffect(() => {
    if (keepOpen || revealKey !== undefined) setState(current => current === 'open' ? current : 'opening');
  }, [keepOpen, revealKey]);

  useLayoutEffect(() => {
    if (state === 'opening') {
      // Apply the visible grid's 0fr start size before expanding its track.
      grid.current?.getBoundingClientRect();
      setState('open');
    }
    if (state !== 'closing') return;
    const duration = document.documentElement.dataset.motion === 'dramatic' ? 260 : 220;
    const timer = window.setTimeout(() => setState('closed'), duration);
    return () => window.clearTimeout(timer);
  }, [state]);

  return <details className={`game-disclosure ${className}`} open={state !== 'closed'} data-state={state}
    onToggle={event => {
      if (event.target !== event.currentTarget) return;
      const nativeOpen = event.currentTarget.open;
      setState(current => nativeOpen ? current === 'closed' ? 'open' : current : keepOpen ? 'opening' : 'closed');
    }}>
    <summary aria-controls={contentId} aria-describedby={subtitle ? subtitleId : undefined} aria-expanded={state === 'open'} aria-disabled={keepOpen || undefined} onClick={event => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (state !== 'open') {
        setState('opening');
        return;
      }
      if (keepOpen) return;
      if (grid.current?.contains(document.activeElement)) event.currentTarget.focus();
      setState(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'closed' : 'closing');
    }}>
      <Heading className={`game-disclosure__heading ${headingClassName}`}>
        <span className="game-disclosure__title">{title}</span>
        {subtitle && <span id={subtitleId} className="game-disclosure__count" aria-hidden="true">{subtitle}</span>}
        {count !== undefined && <span className="game-disclosure__count" aria-hidden="true">{count} 条</span>}
        <ChevronRight className="game-disclosure__chevron" size={17} strokeWidth={1.7} aria-hidden="true" />
      </Heading>
    </summary>
    <div ref={grid} id={contentId} className="game-disclosure__grid" inert={state === 'closing'} aria-hidden={state === 'closing' || undefined}
      onTransitionEnd={event => {
        if (event.target === event.currentTarget && event.propertyName === 'grid-template-rows' && state === 'closing') setState('closed');
      }}>
      <div className="game-disclosure__clip"><div className="game-disclosure__body">{children}</div></div>
    </div>
  </details>;
}
