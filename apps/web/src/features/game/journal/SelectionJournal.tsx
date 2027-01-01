import { useCopy } from '../../../shared/i18n';
import { createContext, useContext, type ReactNode } from 'react';
import { ArrowLeft, Bookmark, ClipboardList } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import './selection-journal.css';

// 原生弹窗会阻止操作背后的导航，弹窗内的入口也由当前说书工作区提供。
export const OpenSelectionJournal = createContext<((title: string) => void) | undefined>(undefined);

export function SelectionJournalButton({ title, textOnly }: { title: string; textOnly?: boolean }) {
  const { t } = useCopy();
  const open = useContext(OpenSelectionJournal);
  return open && <button type="button" className={`${textOnly ? 'text-button' : 'live-tool'} selection-journal-trigger`}
    aria-haspopup="dialog" aria-label={t('全局日志')} onClick={() => open(title)}>
    {!textOnly && <ClipboardList size={16} aria-hidden="true" />}{t('日志')}
  </button>;
}

export function SelectionJournal({ title, children, onClose }: { title: string; children: ReactNode; onClose(): void }) {
  const { t } = useCopy();
  return <Modal title={t('全局日志')} onClose={onClose} footer={<div className="selection-journal-return">
    <Bookmark size={17} aria-hidden="true" />
    <span title={title}>{title}</span>
    <button type="button" className="button button--primary" onClick={onClose}>
      <ArrowLeft size={16} aria-hidden="true" />返回选择
    </button>
  </div>}>
    <div className="selection-journal">{children}</div>
  </Modal>;
}
