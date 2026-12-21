import { useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { Faction } from '../model';
import type { SendCommand } from '../panels/types';

export type RoomEndAction = 'close' | 'forceFinish';

export function RoomEndDialog({ action, disabled, send, onClose }: {
  action: RoomEndAction; disabled: boolean; send: SendCommand; onClose(): void;
}) {
  const [winner, setWinner] = useState<Faction>();
  const disband = action === 'close';
  function submit() {
    if (disband) {
      if (send({ type: 'close' })) onClose();
    } else if (winner && send({ type: 'forceFinish', faction: winner, text: '说书人手动结束对局' })) onClose();
  }
  return <Modal title={disband ? '解散房间' : '结束对局'} onClose={onClose} footer={<>
    <button type="button" className="button button--secondary" onClick={onClose}>取消</button>
    <button type="button" className="button button--danger" disabled={disabled || (!disband && !winner)} onClick={submit}>
      {disband ? '确认解散' : '确认结束'}
    </button>
  </>}>
    {disband ? <p>解散后所有成员将回到大厅，房间不再可用。</p> : <>
      <p>仅在异常情况下提前结束对局。请选择获胜阵营，确认后将立即结算并保存结果。</p>
      <div className="room-end-winner" role="radiogroup" aria-label="获胜阵营">
        <label><input type="radio" name="forced-winner" checked={winner === 'good'} onChange={() => setWinner('good')} />善良获胜</label>
        <label><input type="radio" name="forced-winner" checked={winner === 'evil'} onChange={() => setWinner('evil')} />邪恶获胜</label>
      </div>
    </>}
  </Modal>;
}
