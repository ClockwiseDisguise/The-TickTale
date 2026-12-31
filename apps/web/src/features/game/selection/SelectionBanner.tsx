import type { RefObject } from 'react';
import { X } from 'lucide-react';
import { PanelBanner } from '../panels/PanelBanner';
import { selectionReady, type Selection } from './types';

export function SelectionBanner({ selection, cancel, clearPreset, contentRef, exiting = false, onExited, mobile, showCancel = true }: {
  selection: Selection; cancel(): void; contentRef: RefObject<HTMLDivElement | null>; exiting?: boolean; onExited?(): void;
  mobile?: boolean; showCancel?: boolean; clearPreset?: { disabled: boolean; onClick(): void };
}) {
  const minimum = selection.min ?? selection.count;
  const count = selection.placement ? mobile ? '确认后生效' : '点击玩家选座，再点同一人换边。确认后生效。'
    : !selection.allowedCounts && minimum < selection.count
    ? `已选 ${selection.selected.length} 项 · 可选 ${minimum}–${selection.count} 项`
    : selection.count > 1 && selection.selected.length === selection.count
    ? selectionReady(selection) ? `已选满 ${selection.count} 项，请返回预览后确认` : '请先取消一人，再选入必选玩家。'
    : `已选 ${selection.selected.length} / ${selection.count}${selection.allowedCounts ? ` · 可选 ${selection.allowedCounts.join(' 或 ')} 项` : ''}`;
  const clearButton = clearPreset && <button type="button" className="button button--secondary" {...clearPreset}>清除预设</button>;
  if (mobile) return <div className="mobile-selection-banner">
    <p role="status"><strong title={selection.title}>{selection.title}</strong><small>{count}</small></p>
    {clearButton}
    {showCancel && <button type="button" className="button button--ghost" onClick={cancel}>{!clearPreset && <X size={16} />}取消</button>}
  </div>;
  return <PanelBanner title={selection.title} detail={count} extraAction={clearButton}
    actionLabel="取消" actionIcon={<X size={16} />} onAction={cancel} contentRef={contentRef} compact measurementKey={selection.kind} exiting={exiting} onExited={onExited} />;
}
