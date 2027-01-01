import { useCopy } from '../../../shared/i18n';
import { selectionReady, type Selection } from '../selection/types';

export function MobileSelectionDock({ selection, names, onCancel, onReturn }: {
  selection: Selection; names: string[]; onCancel(): void; onReturn(): void;
}) {
  const { t, english } = useCopy();
  const ready = selectionReady(selection);
  const full = selection.count > 1 && selection.selected.length === selection.count;
  const count = english
    ? full ? ready ? 'Ready to review' : 'Include required player' : `Selected ${selection.selected.length}/${selection.count}`
    : full
    ? ready ? '已选满，请返回预览' : '请换入必选玩家'
    : `已选 ${selection.selected.length}/${selection.count}`;
  return <div className="mobile-selection-dock" aria-label={t('选人操作')}>
    <div className="mobile-selection-dock__picks" role="status">
      <strong>{count}</strong>{names.length > 0 && <small title={names.join(english ? ', ' : '、')}>{names.join(english ? ', ' : '、')}</small>}
    </div>
    <button type="button" className="button button--secondary" onClick={onCancel}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={!ready} onClick={onReturn}>{t('完成返回')}</button>
  </div>;
}
