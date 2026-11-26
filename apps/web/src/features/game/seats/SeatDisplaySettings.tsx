import { useId, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { useMotionMode } from '../../../shared/motionMode';
import { MotionModeOptions } from '../../../shared/ui/MotionModeOptions';
import { seatListActive, type SeatView } from './seatView';

export function SeatDisplaySettings({ avatars, onAvatarsChange, seatView, seatCount, onSeatViewChange }: {
  avatars: boolean; onAvatarsChange(value: boolean): void; seatView: SeatView | null; seatCount: number; onSeatViewChange(value: SeatView): void;
}) {
  const [settings, setSettings] = useState(false);
  const [motion, setMotion] = useMotionMode();
  const settingsId = useId();
  const listView = seatListActive(seatView, seatCount);
  return <div className="table-config">
    <button className="icon-button" aria-label="座位显示设置" aria-controls={settingsId} aria-expanded={settings} onClick={() => setSettings(value => !value)}><Settings2 size={18} /></button>
    {settings && <div id={settingsId} className="table-config__popover">
      <div className="table-config__row table-config__layout"><span id={`${settingsId}-layout`}>座位布局</span><div className="seat-view-switch" role="group" aria-labelledby={`${settingsId}-layout`}>
        <button type="button" aria-pressed={!listView} onClick={() => onSeatViewChange('circle')}>圆桌</button>
        <button type="button" aria-pressed={listView} onClick={() => onSeatViewChange('list')}>座位列表</button>
      </div></div>
      <div className="table-config__row"><span id={`${settingsId}-label`}>显示玩家头像</span><button type="button" className="table-avatar-switch" role="switch" aria-labelledby={`${settingsId}-label`} aria-checked={avatars} onClick={() => onAvatarsChange(!avatars)}><span className="table-avatar-switch__track" aria-hidden="true"><span className="table-avatar-switch__thumb" /></span></button></div>
      <div className="table-config__row">
        <span id={`${settingsId}-motion`}>动效表现</span>
        <MotionModeOptions labelId={`${settingsId}-motion`} mode={motion} onChange={setMotion} compact />
      </div>
    </div>}
  </div>;
}
