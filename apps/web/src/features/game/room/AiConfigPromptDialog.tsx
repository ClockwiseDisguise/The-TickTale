import { Modal } from '../../../shared/ui/Modal';
import { aiConfigIssueCopy, type AiConfigIssue } from '../preparation/SetupControls';

export function AiConfigPromptDialog({ issue, trialMaxSeats, onClose, onOpenSettings }: {
  issue: AiConfigIssue;
  trialMaxSeats?: number;
  onClose(): void;
  onOpenSettings?: () => void;
}) {
  const copy = aiConfigIssueCopy(issue, trialMaxSeats);
  return <Modal
    title={copy.title}
    onClose={onClose}
    footer={copy.actionLabel && onOpenSettings
      ? <><button type="button" className="button button--secondary" onClick={onClose}>稍后再说</button><button type="button" className="button button--primary" onClick={() => { onClose(); onOpenSettings(); }}>{copy.actionLabel}</button></>
      : <button type="button" className="button button--primary" onClick={onClose}>知道了</button>}>
    <p>{copy.modal}</p>
    {copy.actionLabel && <p className="muted">前往设置不会退出当前房间，调整后可随时返回继续开局。</p>}
  </Modal>;
}
