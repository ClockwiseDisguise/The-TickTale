import { Ellipsis } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

export type MemberAction = { label: string; accessibleLabel?: string; run(): void; disabled?: boolean; danger?: boolean };

export function MemberActionsMenu({ name, actions }: { name: string; actions: MemberAction[] }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const initialFocus = useRef<'first' | 'last'>('first');

  useLayoutEffect(() => {
    if (!open) return;
    const items = menu.current?.querySelectorAll<HTMLButtonElement>('button');
    items?.[initialFocus.current === 'first' ? 0 : items.length - 1]?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('click', dismiss);
    return () => document.removeEventListener('click', dismiss);
  }, [open]);

  function closeAndRestoreFocus() {
    setOpen(false);
    trigger.current?.focus();
  }

  const label = `${name}更多操作`;
  return <div ref={root} className="member-actions-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className="member-actions-menu__trigger" aria-label={label} aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? menuId : undefined} onClick={() => { initialFocus.current = 'first'; setOpen(current => !current); }} onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        initialFocus.current = event.key === 'ArrowDown' ? 'first' : 'last';
        setOpen(true);
      }}><Ellipsis size={18} aria-hidden="true" /></button>
    {open && <div ref={menu} id={menuId} role="menu" aria-label={label} className="member-actions-menu__items" onKeyDown={event => {
      if (event.key === 'Tab') {
        closeAndRestoreFocus();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeAndRestoreFocus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }}>
      {actions.map(action => <button type="button" key={action.label} role="menuitem" tabIndex={-1} aria-disabled={action.disabled || undefined}
        aria-label={action.accessibleLabel} className={action.danger ? 'text-danger' : undefined} onClick={() => {
          if (action.disabled) return;
          closeAndRestoreFocus();
          action.run();
        }}>{action.label}</button>)}
    </div>}
  </div>;
}
