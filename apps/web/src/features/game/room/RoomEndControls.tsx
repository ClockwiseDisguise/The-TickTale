import { DoorClosed, Flag, Info } from 'lucide-react';
import { useId, useState } from 'react';
import type { RoomEndAction } from './RoomEndDialog';
import './room-end-controls.css';

export interface RoomEndOptions {
  showFinish: boolean;
  showDisband: boolean;
  action: RoomEndAction;
  disabled: boolean;
  open(action: RoomEndAction): void;
}

export function RoomEndControls({ options, onDismiss }: { options: RoomEndOptions; onDismiss?(): void }) {
  const [expanded, setExpanded] = useState(false);
  const helpId = useId();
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
      <h3>房间与对局</h3>
      <button type="button" className="room-end-controls__info" aria-label="房间与对局操作说明"
        aria-expanded={expanded} aria-controls={helpId} onClick={() => setExpanded(value => !value)}>
        <Info size={16} aria-hidden="true" />
      </button>
    </div>
    <div className="room-end-controls__actions">
      {options.showFinish && <button type="button" aria-haspopup="dialog"
        disabled={options.disabled || options.action !== 'forceFinish'} onClick={() => open('forceFinish')}>
        <Flag size={15} aria-hidden="true" />结束对局
      </button>}
      {options.showDisband && <button type="button" className="room-end-controls__disband" aria-haspopup="dialog"
        disabled={options.disabled || options.action !== 'close'} onClick={() => open('close')}>
        <DoorClosed size={15} aria-hidden="true" />解散房间
      </button>}
    </div>
    <dl id={helpId} hidden={!expanded} className="room-end-controls__help">
      <dt>结束对局</dt><dd>说书人可在白天或夜晚选定获胜阵营，提前结算并保留房间。</dd>
      <dt>解散房间</dt><dd>房主可在发牌前或结算后关闭房间，所有成员返回大厅。</dd>
    </dl>
  </div>;
}
