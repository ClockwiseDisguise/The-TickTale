import { Modal } from '../../../shared/ui/Modal';

export function RoomConfirmDialog({ confirmation, onClose }: {
  confirmation: { title: string; body: string; action(): void };
  onClose(): void;
}) {
  return <Modal title={confirmation.title} onClose={onClose} footer={<>
    <button className="button button--secondary" onClick={onClose}>取消</button>
    <button className="button button--primary" onClick={() => { onClose(); confirmation.action(); }}>确认</button>
  </>}>
    <p>{confirmation.body}</p>
  </Modal>;
}
