import { useCopy } from '../i18n';
import { useId, useState, type ReactNode } from 'react';
import { ChevronRight, Ellipsis } from 'lucide-react';
import { compactViewportQuery, useViewportMatch } from '../useViewportMatch';
import { Disclosure } from './Disclosure';
import { LoadingDots } from './LoadingDots';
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

export function compactCatalogOrder<T>(options: readonly T[], isSelected: (option: T) => boolean, limit: number): T[] {
  const selectedIndex = options.findIndex(isSelected);
  const selectedOption = selectedIndex > 0 ? options[selectedIndex] : undefined;
  const ordered = selectedOption === undefined
    ? options
    : [selectedOption, ...options.slice(0, selectedIndex), ...options.slice(selectedIndex + 1)];
  return ordered.slice(0, limit);
}

export function CompactPicker({ title, icon, note, busy, loadingLabel, error, onRetry, total, capacity, renderOptions }: {
  title: string; icon: ReactNode; note: string; busy?: boolean; loadingLabel: string; error: string; onRetry(): void;
  total?: number; capacity: number; renderOptions(compact: boolean): ReactNode;
}) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const ready = !error && total !== undefined;
  const hasMore = compact && ready && total > capacity;
  return <>
    <section className="settings-section" aria-labelledby={titleId}>
      <div className="settings-section__heading">
        <h3 id={titleId}>{icon}{title}</h3>
        {busy && <span className="settings-section__status" role="status">{t('正在保存…')}</span>}
        {hasMore && <button type="button" className="settings-section__more" aria-haspopup="dialog" aria-expanded={open}
          onClick={() => setOpen(true)}>查看全部<ChevronRight size={14} /></button>}
      </div>
      <p className="settings-section__note">{note}</p>
      {error
        ? <div className="records-message" role="alert"><p>{error}</p><button type="button" className="button button--secondary" onClick={onRetry}>{t('重新加载')}</button></div>
        : total === undefined
          ? <LoadingDots label={loadingLabel} />
          : renderOptions(compact)}
    </section>
    {compact && open && <Modal title={title} onClose={() => setOpen(false)} dismissible={!busy}>
      <div className="settings-catalog">
        <div className="settings-section">
          <p className="settings-section__note">{note}</p>
          {renderOptions(false)}
        </div>
      </div>
    </Modal>}
  </>;
}
