import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { Faction } from '../model';
import type { SendCommand } from '../panels/types';

export type RoomEndAction = 'close' | 'forceFinish' | 'abortRoom';

export function RoomEndDialog({ action, gameId, disabled, send, onClose }: {
  action: RoomEndAction; gameId?: string; disabled: boolean; send: SendCommand; onClose(): void;
}) {
  const { t } = useCopy();
  const [winner, setWinner] = useState<Faction>();
  const disband = action === 'close';
  const abort = action === 'abortRoom';
  function submit() {
    if (abort) {
      if (gameId && send({ type: 'abortRoom', gameId })) onClose();
    } else if (disband) {
      if (send({ type: 'close' })) onClose();
    } else if (winner && send({ type: 'forceFinish', faction: winner, text: '说书人手动结束对局' })) onClose();
  }
  return <Modal title={abort ? '中止对局并解散房间' : disband ? t('解散房间') : t('结束对局')} onClose={onClose} footer={<>
    <button type="button" className="button button--secondary" onClick={onClose}>{t('取消')}</button>
    <button type="button" className="button button--danger" disabled={disabled || (action === 'forceFinish' && !winner)} onClick={submit}>
      {abort ? '确认中止并解散' : disband ? '确认解散' : '确认结束'}
    </button>
  </>}>
    {abort ? <p>{t('本局将立即中止，不判定胜负，不计入战绩。房间解散后，所有成员返回大厅，无法恢复本局。')}</p>
      : disband ? <p>{t('解散后所有成员将回到大厅，房间不再可用。')}</p> : <>
      <p>{t('仅在异常情况下提前结束对局。请选择获胜阵营，确认后将立即结算并保存结果。')}</p>
      <div className="room-end-winner" role="radiogroup" aria-label={t('获胜阵营')}>
        <label><input type="radio" name="forced-winner" checked={winner === 'good'} onChange={() => setWinner('good')} />{t('善良获胜')}</label>
        <label><input type="radio" name="forced-winner" checked={winner === 'evil'} onChange={() => setWinner('evil')} />{t('邪恶获胜')}</label>
      </div>
    </>}
  </Modal>;
}
