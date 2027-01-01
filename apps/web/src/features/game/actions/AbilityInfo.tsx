import { useCopy } from '../../../shared/i18n';
import { Info, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ROOM_CATEGORY_NAMES, type RoomRole } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';

export function AbilityInfo({ role }: { role: RoomRole }) {
  const { t, label, ability } = useCopy();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<'closed' | 'preview' | 'pinned'>('closed');
  const open = mode !== 'closed';

  function close() {
    setMode('closed');
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setMode('closed');
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (root.current?.contains(document.activeElement)) close();
      else setMode('closed');
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  return <div className="ability-info" ref={root}
    onPointerEnter={event => { if (event.pointerType === 'mouse' && !open) setMode('preview'); }}
    onPointerLeave={() => { if (mode === 'preview') setMode('closed'); }}>
    <button type="button" ref={trigger} className="ability-info__trigger" aria-label={t('技能说明')}
      aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setMode(mode === 'pinned' ? 'closed' : 'pinned')}>
      <Info size={18} aria-hidden="true" />
    </button>
    {open && <section id={id} className="ability-info__panel" aria-label={label(role.name) + t('技能说明')}>
      <div className="ability-info__heading">
        <RoleIcon role={role} size={32} />
        <strong>{label(role.name)}</strong>
        <span>{label(ROOM_CATEGORY_NAMES[role.category])}</span>
        <button type="button" aria-label={t('关闭技能说明')} onClick={close}><X size={16} aria-hidden="true" /></button>
      </div>
      <p>{ability(role)}</p>
    </section>}
  </div>;
}
