import type { RefObject } from 'react';
import { X } from 'lucide-react';
import { PanelBanner } from '../panels/PanelBanner';
import type { Selection } from './types';

export function SelectionBanner({ selection, cancel, contentRef, exiting = false, onExited, mobile, showCancel = true }: {
  selection: Selection; cancel(): void; contentRef: RefObject<HTMLDivElement | null>; exiting?: boolean; onExited?(): void;
  mobile?: boolean; showCancel?: boolean;
}) {
  const count = `已选 ${selection.selected.length} / ${selection.count}`;
  if (mobile) return <div className="mobile-selection-banner">
    <p role="status"><strong title={selection.title}>{selection.title}</strong><small>{count}</small></p>
    {showCancel && <button type="button" className="button button--ghost" onClick={cancel}><X size={16} />取消</button>}
  </div>;
  return <PanelBanner title={selection.title} detail={count}
    actionLabel="取消" actionIcon={<X size={16} />} onAction={cancel} contentRef={contentRef} compact measurementKey={selection.kind} exiting={exiting} onExited={onExited} />;
}
