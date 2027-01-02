import { useCopy } from '../../../shared/i18n';
import { DoorClosed, Flag, Info, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import type { RoomEndAction } from './RoomEndDialog';
import './room-end-controls.css';

export interface RoomEndOptions {
  showFinish: boolean;
  canFinish: boolean;
  roomAction?: 'close' | 'abortRoom';
  disabled: boolean;
  abortDisabled: boolean;
  restart?(): void;
  live?: boolean;
  open(action: RoomEndAction): void;
}

export function RoomEndControls({ options, onDismiss }: { options: RoomEndOptions; onDismiss?(): void }) {
  const { t } = useCopy();
  const [expanded, setExpanded] = useState(false);
  const helpId = useId();
  const { roomAction } = options;
  function open(action: RoomEndAction) {
    onDismiss?.();
    options.open(action);
  }
  return <div className="room-end-controls" onKeyDown={event => {
    if (expanded && event.key === 'Escape') {
      event.stopPropagation();
      setExpanded(false);
    }
  }}>
    <div className="room-end-controls__title">
      <h3>{t('房间与对局')}</h3>
      <button type="button" className="room-end-controls__info" aria-label={t('房间与对局操作说明')}
        aria-expanded={expanded} aria-controls={helpId} onClick={() => setExpanded(value => !value)}>
        <Info size={16} aria-hidden="true" />
      </button>
    </div>
    <div className="room-end-controls__actions">
      {options.showFinish && <button type="button" aria-haspopup="dialog"
        disabled={options.disabled || !options.canFinish} onClick={() => open('forceFinish')}>
        <Flag size={15} aria-hidden="true" />{t('结束对局')}
      </button>}
      {options.restart && <button type="button" aria-haspopup="dialog" disabled={options.disabled}
        onClick={() => { onDismiss?.(); options.restart?.(); }}>
        <RotateCcw size={15} aria-hidden="true" />{t('重新开始')}
      </button>}
      {roomAction && <button type="button" className="room-end-controls__disband" aria-haspopup="dialog"
        disabled={roomAction === 'abortRoom' ? options.abortDisabled : options.disabled} onClick={() => open(roomAction)}>
        <DoorClosed size={15} aria-hidden="true" />{roomAction === 'abortRoom' ? t('中止并解散') : t('解散房间')}
      </button>}
    </div>
    <dl id={helpId} hidden={!expanded} className="room-end-controls__help">
      {options.showFinish && <><dt>{t('结束对局')}</dt><dd>{t('说书人可在白天或夜晚选定获胜阵营，提前结算并保留房间。')}</dd></>}
      {options.restart && <><dt>{t('重新开始')}</dt><dd>{options.live
        ? t('可选择全新对局，或沿用本桌的剧本、座次和昵称。')
        : t('重新开始会清空当前对局的进度，确认后无法恢复。')}</dd></>}
      {!options.restart && <>
        <dt>{t('中止并解散')}</dt><dd>{t('房主可在对局中随时解散房间，不判定胜负，不计入战绩。')}</dd>
        <dt>{t('解散房间')}</dt><dd>{t('房主可在发牌前或结算后关闭房间，所有成员返回大厅。')}</dd>
      </>}
    </dl>
  </div>;
}
