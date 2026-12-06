import { selectionReady, type Selection } from '../selection/types';

export function MobileSelectionDock({ selection, names, onCancel, onReturn }: {
  selection: Selection; names: string[]; onCancel(): void; onReturn(): void;
}) {
  const count = `已选 ${selection.selected.length}/${selection.count}`;
  return <div className="mobile-selection-dock" aria-label="选人操作">
    <div className="mobile-selection-dock__picks" role="status">
      <strong>{selection.count > 1 && selection.selected.length === selection.count ? '已选满，请返回预览' : count}</strong>{names.length > 0 && <small title={names.join('、')}>{names.join('、')}</small>}
    </div>
    <button type="button" className="button button--secondary" onClick={onCancel}>取消</button>
    <button type="button" className="button button--primary" disabled={!selectionReady(selection)} onClick={onReturn}>完成返回</button>
  </div>;
}
