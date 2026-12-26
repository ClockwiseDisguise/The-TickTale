import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BookOpen, ChevronRight, CircleHelp, Ellipsis, EyeClosed, Gamepad2, KeyRound, LogOut, Menu, PenLine, RotateCcw, UserPlus } from 'lucide-react';
import { RoomVoiceOptions } from '../voice/VoiceRoom';
import { RoomEndControls, type RoomEndOptions } from '../room/RoomEndControls';
import { StorytellingDemoHint } from '../../single-player/GuestGuide';
import './room-options.css';
import { seatListActive, type SeatView } from './seatView';

export function SeatDisplaySettings({ avatars, onAvatarsChange, seatView, seatCount, onSeatViewChange, canRename = false, onRename, canSetRoomKey = false, onSetRoomKey, onAccessSettings, themeSwitch, gameSettings, endOptions, liveActions, showMenuLabel, saveSwitch, accountMenu }: {
  showMenuLabel?: boolean;
  saveSwitch?: ReactNode;
  accountMenu?: ReactNode;
  endOptions?: RoomEndOptions;
  liveActions?: { shield?(): void; tutorialHint?: { ownerId?: string }; tutorial?(): void; help?(): void; restart?(): void; restartDisabled: boolean; leave(): void };
  gameSettings?: { label: string; open(): void };
  avatars: boolean; onAvatarsChange(value: boolean): void; seatView: SeatView | null; seatCount: number; onSeatViewChange(value: SeatView): void;
  canRename?: boolean; onRename?(): void; canSetRoomKey?: boolean; onSetRoomKey?(): void; onAccessSettings?(): void; themeSwitch?: ReactNode;
}) {
  const [settings, setSettings] = useState(false);
  const settingsId = useId();
  const listView = seatListActive(seatView, seatCount);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function dismiss() {
    setSettings(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!settings) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setSettings(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [settings]);

  return <div ref={root} className="table-config" onKeyDown={e => {
    if (settings && e.key === 'Escape' && !root.current?.querySelector('dialog[open]')) {
      e.stopPropagation();
      dismiss();
    }
  }}>
    <button ref={trigger} type="button" className={showMenuLabel ? 'table-config__menu' : 'icon-button'} aria-label={showMenuLabel ? undefined : '更多设置'}
      title="更多设置" aria-controls={settingsId} aria-expanded={settings} onClick={() => setSettings(value => !value)}>
      {showMenuLabel ? <><Menu size={17} aria-hidden="true" />菜单</> : <Ellipsis size={21} aria-hidden="true" />}
    </button>
    {!settings && liveActions?.tutorialHint && liveActions.tutorial &&
      <StorytellingDemoHint key={liveActions.tutorialHint.ownerId} ownerId={liveActions.tutorialHint.ownerId} start={liveActions.tutorial} menu={trigger} />}
    {settings && <div id={settingsId} className="table-config__popover room-options" role="group" aria-label="房间选项">
      {(canRename || canSetRoomKey || onAccessSettings || gameSettings || endOptions || liveActions?.shield || liveActions?.tutorial || liveActions?.help) && <section>
        {endOptions ? <RoomEndControls options={endOptions} onDismiss={dismiss} /> : <h3>房间与对局</h3>}
        {onAccessSettings && <button type="button" className="room-option" onClick={() => { dismiss(); onAccessSettings(); }}>
          <UserPlus size={16} />邀请与准入<ChevronRight size={15} /></button>}
        {gameSettings && <button type="button" className="room-option" onClick={() => { dismiss(); gameSettings.open(); }}>
          <Gamepad2 size={16} />{gameSettings.label}<ChevronRight size={15} /></button>}
        {saveSwitch}
        {liveActions?.shield && <button type="button" className="room-option" aria-haspopup="dialog"
          onClick={() => { dismiss(); liveActions.shield?.(); }}>
          <EyeClosed size={16} /><span>暂停并遮屏</span></button>}
        {liveActions?.tutorial && <button type="button" className="room-option" aria-haspopup="dialog"
          onClick={() => { dismiss(); liveActions.tutorial?.(); }}>
          <BookOpen size={16} />操作演示<ChevronRight size={15} /></button>}
        {liveActions?.help && <button type="button" className="room-option" aria-haspopup="dialog"
          onClick={() => { dismiss(); liveActions.help?.(); }}>
          <CircleHelp size={16} />体验说明<ChevronRight size={15} /></button>}
        {canRename && <button type="button" className="room-option" onClick={() => { dismiss(); onRename?.(); }}>
          <PenLine size={16} />房间名称<ChevronRight size={15} /></button>}
        {canSetRoomKey && <button type="button" className="room-option" onClick={() => { dismiss(); onSetRoomKey?.(); }}>
          <KeyRound size={16} />房间密钥<ChevronRight size={15} /></button>}
      </section>}
      <RoomVoiceOptions dismiss={dismiss} />
      <section>
        <h3>本机显示</h3>
        <div className="table-config__row table-config__layout"><span id={`${settingsId}-layout`}>座位布局</span><div className="seat-view-switch" role="group" aria-labelledby={`${settingsId}-layout`}>
          <button type="button" aria-pressed={!listView} onClick={() => onSeatViewChange('circle')}>圆桌</button>
          <button type="button" aria-pressed={listView} onClick={() => onSeatViewChange('list')}>座位列表</button>
        </div></div>
        <div className="table-config__row"><span id={`${settingsId}-label`}>显示玩家头像</span><button type="button" className="table-avatar-switch" role="switch" aria-labelledby={`${settingsId}-label`} aria-checked={avatars} onClick={() => onAvatarsChange(!avatars)}><span className="table-avatar-switch__track" aria-hidden="true"><span className="table-avatar-switch__thumb" /></span></button></div>
        {themeSwitch && <div className="table-config__row table-config__theme"><span>界面主题</span>{themeSwitch}</div>}
      </section>
      {accountMenu && <section className="room-options__account"><h3>个人菜单</h3>{accountMenu}</section>}
      {liveActions && <section>
        {liveActions.restart && <button type="button" className="room-option" aria-haspopup="dialog" disabled={liveActions.restartDisabled}
          onClick={() => { dismiss(); liveActions.restart?.(); }}>
          <RotateCcw size={16} /><span>重新开始</span></button>}
        <button type="button" className="room-option" onClick={() => { dismiss(); liveActions.leave(); }}>
          <LogOut size={16} /><span>退出对局</span></button>
      </section>}
    </div>}
  </div>;
}
