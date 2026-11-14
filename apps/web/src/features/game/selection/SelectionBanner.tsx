import type { RefObject } from 'react';
import { X } from 'lucide-react';
import { PanelBanner } from '../panels/PanelBanner';
import type { Selection } from './types';

export function SelectionBanner({ selection, cancel, contentRef, exiting = false, onExited }: { selection: Selection; cancel(): void; contentRef: RefObject<HTMLDivElement | null>; exiting?: boolean; onExited?(): void }) {
  return <PanelBanner title={selection.title} detail={`已选择 ${selection.selected.length} / ${selection.count} · 点击高亮项`} actionLabel="取消" actionIcon={<X size={16} />} onAction={cancel} contentRef={contentRef} compact measurementKey={selection.kind} exiting={exiting} onExited={onExited} />;
}
