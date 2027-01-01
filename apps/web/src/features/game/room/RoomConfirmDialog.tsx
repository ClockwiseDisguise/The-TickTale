import { useCopy } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/Modal';

export function RoomConfirmDialog({ confirmation, onClose }: {
  confirmation: { title: string; body: string; action(): void };
  onClose(): void;
}) {
  const { t } = useCopy();
  return <Modal title={confirmation.title} onClose={onClose} footer={<>
    <button className="button button--secondary" onClick={onClose}>{t('取消')}</button>
    <button className="button button--primary" onClick={() => { onClose(); confirmation.action(); }}>{t('确认')}</button>
  </>}>
    <p>{confirmation.body}</p>
  </Modal>;
}
