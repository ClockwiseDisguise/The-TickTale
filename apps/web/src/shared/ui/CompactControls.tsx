import { useState, type ReactNode } from 'react';
import { ChevronRight, Ellipsis } from 'lucide-react';
import { compactViewportQuery, useViewportMatch } from '../useViewportMatch';
import { Disclosure } from './Disclosure';
import { Modal } from './Modal';

/** Keep controls mounted while folded, including unfinished form fields. */
export function CompactGroup({ title, summary, children, defaultOpen, revealKey, className = '' }: {
  title: ReactNode; summary?: ReactNode; children: ReactNode; defaultOpen?: boolean; revealKey?: string; className?: string;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  return compact ? <Disclosure title={title} summary={summary} defaultOpen={defaultOpen} revealKey={revealKey}
    className={`compact-group ${className}`}>{children}</Disclosure> : <>{children}</>;
}

export function CompactMenu({ title, trigger, children, disabled, className = '' }: {
  title: string; trigger?: ReactNode; children: ReactNode; disabled?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={trigger ? 'compact-link ' + className : 'icon-button compact-more'}
      aria-label={trigger ? undefined : title} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)}>
      {trigger ?? <Ellipsis size={18} />}
    </button>
    {open && <Modal title={title} onClose={() => setOpen(false)}>
      <div className="compact-menu" onClick={event => {
        if ((event.target as Element).closest('button:not(:disabled):not([aria-disabled="true"])')) setOpen(false);
      }}>{children}</div>
    </Modal>}
  </>;
}

export function CompactOptions({ label, value, options, change }: {
  label: string; value: string; options: Record<string, string>; change(value: string): void;
}) {
  return <div className="compact-options" role="group" aria-label={label}>
    {Object.entries(options).map(([id, name]) =>
      <button key={id} type="button" aria-pressed={value === id} onClick={() => change(id)}>{name}</button>)}
  </div>;
}

export function CompactPicker({ title, icon, current, preview, children, busy }: {
  title: string; icon: ReactNode; current: string; preview?: ReactNode; children: ReactNode; busy?: boolean;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const [open, setOpen] = useState(false);
  if (!compact) return <>{children}</>;
  return <>
    <button type="button" className="compact-link settings-picker" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <strong>{icon}{title}</strong>{preview}<span>{current}</span><ChevronRight size={16} />
    </button>
    {open && <Modal title={title} onClose={() => setOpen(false)} dismissible={!busy}>
      <div className="settings-catalog">{children}</div>
    </Modal>}
  </>;
}
