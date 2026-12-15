import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import './disclosure.css';

/** Native keyboard/visibility semantics; content stays mounted to preserve drafts. */
export function Disclosure({ title, children, className = '', headingLevel = 3, headingClassName = '', defaultOpen = false, count, summary, revealKey }: {
  title: ReactNode; children: ReactNode; className?: string; headingLevel?: 3 | 4;
  headingClassName?: string; defaultOpen?: boolean; count?: number; summary?: ReactNode; revealKey?: string;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const contentId = useId();
  const Heading = headingLevel === 4 ? 'h4' : 'h3';
  useLayoutEffect(() => { if (revealKey !== undefined && details.current) details.current.open = true; }, [revealKey]);
  return <details ref={details} className={`game-disclosure ${className}`} open={defaultOpen}>
    <summary aria-controls={contentId}>
      <Heading className={`game-disclosure__heading ${headingClassName}`}>
        <span className="game-disclosure__title">{title}</span>
        {summary && <span className="game-disclosure__summary">{summary}</span>}
        {count !== undefined && <span className="game-disclosure__count" aria-hidden="true">{count} 条</span>}
        <ChevronRight className="game-disclosure__chevron" size={17} strokeWidth={1.7} aria-hidden="true" />
      </Heading>
    </summary>
    <div className="game-disclosure__body" id={contentId}>{children}</div>
  </details>;
}
