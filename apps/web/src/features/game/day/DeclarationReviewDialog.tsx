import { useCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
import type { ReactNode } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import { isStoryteller, remoteWriteBlocked, type NightAction, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import type { BeginSelection } from '../selection/types';
import { DeclarationSummary } from './DeclarationContent';
import { DeclarationReviewCard } from './DeclarationReviewCard';
import './public-declaration.css';

type Props = {
  snapshot: RoomSnapshot;
  review?: RoomSnapshot['pendingDeclarationReview'];
  outcome?: RoomSnapshot['declarationReviewResult'];
  send: SendCommand;
  error?: string;
  onContinue(): void;
  processingAction?: NightAction;
  begin?: BeginSelection;
  picker?: ReactNode;
  abortControl?: ReactNode;
  now?: RoomTime;
};

export function DeclarationReviewDialog({ snapshot, review, outcome, send, error, onContinue, processingAction, begin, picker, abortControl, now = Date.now() }: Props) {
  const { t } = useCopy();
  const host = isStoryteller(snapshot);
  return <Modal period="day" title={host ? t('白天决策') : '我的声明'} dismissible={false} onClose={() => {}}
    footer={outcome && !outcome.allowed ? <button type="button" className="button button--primary" onClick={onContinue}>{t('继续')}</button> : abortControl}>
    <div className="public-declaration">
      {host ? <>
        <DeclarationReviewCard snapshot={snapshot} review={review} processingAction={processingAction} send={send} begin={begin ?? (() => {})} now={now} />
        {picker && <div className="public-declaration__picker game-box--selecting">{picker}</div>}
      </> : <>
        {review && <DeclarationSummary actor={review.actor} claim={review.claim} snapshot={snapshot} />}
        <p role="status" className={outcome ? 'game-callout' : 'muted'}>{outcome
          ? outcome.allowed ? '请稍候，正在公布你的声明。' : '说书人已驳回该声明，不会向其他玩家公开。'
          : '请等说书人确认你的声明。'}</p>
      </>}
      {host && snapshot.storytellerControl?.mode === 'automated' && <button type="button" className="button button--secondary" disabled={remoteWriteBlocked(snapshot)} onClick={() => send({type:'control',yes:false})}>切换人工处理</button>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，正在重连。恢复后同步处理结果。</p>}
      {(error || snapshot.network.error) && <p role="alert">{error || snapshot.network.error}</p>}
    </div>
  </Modal>;
}
