import { useId, useState, type ReactNode } from 'react';
import { Settings2 } from 'lucide-react';
import { seatListActive, type SeatView } from './seatView';

export function SeatDisplaySettings({ avatars, onAvatarsChange, seatView, seatCount, onSeatViewChange, canRename = false, onRename, canSetRoomKey = false, onSetRoomKey, onAccessSettings, themeSwitch }: {
  avatars: boolean; onAvatarsChange(value: boolean): void; seatView: SeatView | null; seatCount: number; onSeatViewChange(value: SeatView): void;
  canRename?: boolean; onRename?(): void; canSetRoomKey?: boolean; onSetRoomKey?(): void; onAccessSettings?(): void; themeSwitch?: ReactNode;
}) {
  const [settings, setSettings] = useState(false);
  const settingsId = useId();
  const listView = seatListActive(seatView, seatCount);
  return <div className="table-config">
    <button className="icon-button" aria-label="座位显示设置" aria-controls={settingsId} aria-expanded={settings} onClick={() => setSettings(value => !value)}><Settings2 size={18} /></button>
    {settings && <div id={settingsId} className="table-config__popover">
      {(canRename || canSetRoomKey) && <div className="table-config__row table-config__rename"><span>修改房间</span><div className="table-config__rename-actions">
        {canRename && <button type="button" className="button button--secondary" onClick={() => { setSettings(false); onRename?.(); }}>名称</button>}
        {canSetRoomKey && <button type="button" className="button button--secondary" onClick={() => { setSettings(false); onSetRoomKey?.(); }}>密钥</button>}
      </div></div>}
      {onAccessSettings && <div className="table-config__row"><span>准入设置</span>
        <button type="button" className="button button--secondary" onClick={() => { setSettings(false); onAccessSettings(); }}>游客与邀请</button>
      </div>}
      <div className="table-config__row table-config__layout"><span id={`${settingsId}-layout`}>座位布局</span><div className="seat-view-switch" role="group" aria-labelledby={`${settingsId}-layout`}>
        <button type="button" aria-pressed={!listView} onClick={() => onSeatViewChange('circle')}>圆桌</button>
        <button type="button" aria-pressed={listView} onClick={() => onSeatViewChange('list')}>座位列表</button>
      </div></div>
      <div className="table-config__row"><span id={`${settingsId}-label`}>显示玩家头像</span><button type="button" className="table-avatar-switch" role="switch" aria-labelledby={`${settingsId}-label`} aria-checked={avatars} onClick={() => onAvatarsChange(!avatars)}><span className="table-avatar-switch__track" aria-hidden="true"><span className="table-avatar-switch__thumb" /></span></button></div>
      {themeSwitch && <div className="table-config__row table-config__theme"><span>界面主题</span>{themeSwitch}</div>}
    </div>}
  </div>;
}
