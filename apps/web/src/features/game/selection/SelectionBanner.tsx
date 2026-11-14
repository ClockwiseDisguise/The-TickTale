import type { RefObject } from 'react';
import { X } from 'lucide-react';
import { PanelBanner } from '../panels/PanelBanner';
import { selectionReady, type Selection } from './types';

export function SelectionBanner({ selection, confirm, blocked, cancel, contentRef, exiting = false, onExited }: {
  selection: Selection; confirm(): void; blocked: boolean; cancel(): void; contentRef: RefObject<HTMLDivElement | null>; exiting?: boolean; onExited?(): void;
}) {
  return <PanelBanner title={selection.title} detail={`待确定 ${selection.selected.length} / ${selection.count}`}
    extraAction={<button type="button" className="button button--primary" disabled={exiting || blocked || !selectionReady(selection)} onClick={confirm}>确定</button>}
    actionLabel="取消" actionIcon={<X size={16} />} onAction={cancel} contentRef={contentRef} compact measurementKey={selection.kind} exiting={exiting} onExited={onExited} />;
}
