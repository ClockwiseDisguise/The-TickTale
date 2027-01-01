import { useCopy } from '../../../shared/i18n';
import { useRoomTime, type RoomTime } from '../roomTime';
import type { CSSProperties, ReactNode } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { DeclarationSummary } from './DeclarationContent';
import { declarationResultText } from './declarations';
import { DeclarationReviewDialog } from './DeclarationReviewDialog';
import './public-declaration.css';
import type { BeginSelection } from '../selection/types';

/** Private review and server-published ceremony share one entry point. */
export function DeclarationFlowDialog({ snapshot, presentation, review, outcome, send, now, onContinue, processingAction, begin, picker, abortControl }: {
  snapshot: RoomSnapshot; presentation?: RoomSnapshot['declarationPresentation']; review?: RoomSnapshot['pendingDeclarationReview'];
  outcome?: RoomSnapshot['declarationReviewResult']; send: SendCommand; now: RoomTime; onContinue(): void;
  processingAction?: NightAction; begin?: BeginSelection; picker?: ReactNode; abortControl?: ReactNode;
}) {
  const { t } = useCopy();
  if (!presentation) return <DeclarationReviewDialog snapshot={snapshot} review={review} outcome={outcome} send={send} onContinue={onContinue} processingAction={processingAction} begin={begin} picker={picker} now={now} abortControl={abortControl} />;
  return <Modal period="day" title={t('公开声明')} dismissible={false} onClose={() => {}} footer={presentation.stage === 'revealed' ? <button className="button button--primary" onClick={onContinue}>{t('继续')}</button> : abortControl}>
    <DeclarationPublication snapshot={snapshot} presentation={presentation} now={now} />
  </Modal>;
}

export function DeclarationPublication({ snapshot, presentation, now }: {
  snapshot: RoomSnapshot; presentation: NonNullable<RoomSnapshot['declarationPresentation']>; now: RoomTime;
}) {
  const { t } = useCopy();
  const revealTime = useRoomTime(now, time => presentation.stage === 'revealing' ? Math.min(time, presentation.revealAt) : 0);
  const result = declarationResultText(snapshot, presentation);
  const progress = presentation.stage === 'revealed' ? 1
    : Math.max(0, Math.min(1, (revealTime - presentation.startedAt) / (presentation.revealAt - presentation.startedAt)));
  return (
    <div className="public-declaration" data-publication-stage={presentation.stage}>
      <DeclarationSummary actor={presentation.actor} claim={presentation.claim} snapshot={snapshot} />
      {presentation.stage === 'revealing' ? <div className="declaration-reveal" style={{ '--declaration-progress': progress } as CSSProperties}><span aria-hidden="true" /><p role="status">{revealTime >= presentation.revealAt ? '正在同步结果…' : t('正在揭示结果…')}</p></div>
        : result && <p className="game-callout" role="status">{result}</p>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，恢复后同步公开结果。</p>}
    </div>
  );
}
