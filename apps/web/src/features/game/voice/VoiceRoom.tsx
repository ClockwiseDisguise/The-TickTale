import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AudioLines, Headphones, LoaderCircle, Mic, MicOff, Moon, PhoneOff, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { voiceRoomAccess, type VoiceRoomAccess } from '@ticktale/protocol/voice';
import { http } from '../../../shared/network';
import { notify } from '../../../shared/ui/useToast';
import type { RoomMember, RoomSnapshot } from '../model';
import { PublicCall, idle, type CallState } from './publicCall';
import './voice.css';

interface VoiceUI {
  state: CallState;
  action: () => void;
  exit: () => void;
  toggleMic: () => void;
  resume: () => void;
  waiting: boolean;
  connected: boolean;
  wasJoined: boolean;
  settings: () => void;
}
const Context = createContext<VoiceUI | null>(null);
const HostContext = createContext<{ paused: boolean; toggle(): Promise<void> } | null>(null);

export function HostVoiceControl() {
  const host = useContext(HostContext);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!host) return null;
  async function change() {
    if (!host || busy) return;
    setBusy(true);
    try { await host.toggle(); }
    catch { notify('语音设置未更新，请检查房主权限后重试。', 'error'); }
    finally { setBusy(false); setConfirm(false); }
  }
  return <div className="voice-owner">
    <span><Headphones size={16} />本房公共语音</span>
    <button className="button button--secondary" type="button" disabled={busy}
      onClick={() => host.paused ? void change() : setConfirm(true)}>{host.paused ? '恢复语音' : '暂停语音'}</button>
    {confirm && !host.paused && <Modal title="暂停本房语音？" onClose={() => setConfirm(false)} dismissible={!busy}
      footer={<><button className="button button--ghost" disabled={busy} onClick={() => setConfirm(false)}>取消</button>
        <button className="button button--danger" disabled={busy} onClick={change}>确认暂停</button></>}>
      <p>本桌成员将退出语音，文字聊天和对局继续。恢复后需要各自重新加入。</p>
    </Modal>}
  </div>;
}

export function VoiceRoom({ enabled, roomId, snapshot, blocked, children }: {
  enabled: boolean; roomId: string; snapshot: RoomSnapshot; blocked: boolean; children: ReactNode;
}) {
  const [access, setAccess] = useState<VoiceRoomAccess>({ enabled: false });
  const available = access.enabled;
  const generation = useRef(0);
  const self = snapshot.roomMembers.find(member => member.self);
  const [state, setState] = useState(idle);
  const [open, setOpen] = useState(false);
  const [wasJoined, setWasJoined] = useState(false);
  const [device, setDevice] = useState('');
  const call = useRef<PublicCall | null>(null);
  const waiting = snapshot.phase === 'night' || (snapshot.phase === 'setup' && !!snapshot.rolesDealt);
  const connected = snapshot.network.connection === 'connected';

  useEffect(() => {
    if (!enabled || !connected) return;
    let active = true;
    async function refresh() {
      if (document.hidden) return;
      const request = ++generation.current;
      try {
        const next = voiceRoomAccess.parse(await http('/voice?roomId=' + encodeURIComponent(roomId), undefined, 'GET', false));
        if (active && request === generation.current) setAccess(next);
      } catch { /* The server enforces revocation independently of this UI refresh. */ }
    }
    void refresh();
    const timer = window.setInterval(refresh, 8000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, connected, roomId, self?.id, self?.host, self?.seat, self?.storyteller]);
  useEffect(() => {
    if (!enabled || !connected || waiting || !available) {
      call.current?.close();
      if (waiting) setState(idle);
      setOpen(false);
    }
  }, [enabled, connected, waiting, available]);
  useEffect(() => { if (blocked) call.current?.mute(); }, [blocked]);
  useEffect(() => {
    const stop = () => call.current?.close();
    const hide = () => { if (document.hidden) call.current?.mute(); };
    const modal = (event: FocusEvent) => {
      const panel = event.target instanceof Element && event.target.closest('dialog.modal[open]');
      if (panel && !panel.querySelector('.voice-settings')) call.current?.mute();
    };
    document.addEventListener('focusin', modal);
    window.addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('focusin', modal);
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', hide);
      stop();
    };
  }, [roomId]);

  const settings = () => setOpen(true);
  function action() {
    if (!enabled || !available || !connected || waiting || blocked) return;
    if (state.status === 'joined') return settings();
    if (state.status === 'joining' || call.current) return;
    const instance = new PublicCall(next => {
      if (call.current !== instance) return;
      if (next.status === 'idle') { call.current = null; setOpen(false); }
      if (next.status === 'joined') setWasJoined(true);
      setState(next);
    });
    call.current = instance;
    void instance.join(roomId);
  }
  function toggleMic() {
    if (state.mic === 'off') void call.current?.unmute(device);
    else call.current?.mute();
  }
  const value = enabled && available ? { state, action, toggleMic, settings, connected, waiting, wasJoined,
    exit() { call.current?.close(); setWasJoined(false); }, resume() { call.current?.resumeAudio(); },
  } : null;

  const control = access.hostControl;
  const owner = enabled && connected && control && self?.host ? {
    paused: control.paused,
    async toggle() {
      const next = voiceRoomAccess.parse(await http('/voice/room', {
        roomId, createdAt: control.createdAt, paused: !control.paused,
      }, 'PUT'));
      generation.current++;
      setAccess(next);
      notify(control.paused ? '本房语音已恢复，成员可以重新加入。' : '本房语音已暂停。', 'success');
    },
  } : null;
  return <Context.Provider value={value}>
    <HostContext.Provider value={owner}>{children}</HostContext.Provider>
    {value && open && call.current && state.status === 'joined' &&
      <VoiceSettings ui={value} call={call.current} members={snapshot.roomMembers} device={device}
        selectDevice={id => { call.current?.mute(); setDevice(id); }} close={() => setOpen(false)} />}
  </Context.Provider>;
}

function MicButton({ ui }: { ui: VoiceUI }) {
  const { mic, canSpeak } = ui.state;
  if (!canSpeak) return <span className="voice-listener"><Headphones size={16} />只听</span>;
  const label = mic === 'opening' ? '取消开麦' : mic === 'on' ? '闭麦' : '开麦';
  return <button type="button" className="voice-mic" aria-label={label} aria-pressed={mic === 'on'} onClick={ui.toggleMic}>
    {mic === 'opening' ? <LoaderCircle size={17} /> : mic === 'on' ? <Mic size={17} /> : <MicOff size={17} />}
    {label}
  </button>;
}

export function VoiceBar() {
  const ui = useContext(Context);
  if (!ui) return null;
  const { state, waiting, connected, wasJoined } = ui;
  const joining = state.status === 'joining';
  const joined = state.status === 'joined';
  const error = connected && !waiting && state.error;
  return <div className="voice-strip" role="group" aria-label="公共语音">
    {!connected || waiting ? <span role="status"><Moon size={16} />{waiting ? '夜间静音' : '等待房间重连'}</span>
      : joined ? <>
        <button type="button" className="voice-channel" aria-label="公共语音设置" onClick={ui.settings}>
          <AudioLines size={18} /><strong>公聊</strong><span>{state.members.length} 人</span></button>
        <MicButton ui={ui} />
        {state.blocked ? <button type="button" onClick={ui.resume}>恢复声音</button>
          : <button type="button" aria-label="声音设置" title="声音设置" onClick={ui.settings}><SlidersHorizontal size={17} /></button>}
        <button type="button" className="voice-leave" aria-label="退出语音" title="退出语音" onClick={ui.exit}><PhoneOff size={17} /></button>
      </> : joining ? <><span role="status">正在连接语音…</span><button type="button" onClick={ui.exit}>取消</button></>
      : <button type="button" onClick={ui.action} className="voice-join">
        <Headphones size={17} />{error ? '重新加入' : wasJoined ? '回到公聊' : '加入语音'}</button>}
    {error && <small role="status">{error}</small>}
  </div>;
}

export function ChatVoice() {
  const ui = useContext(Context);
  if (!ui || ui.waiting || !ui.connected) return null;
  const joined = ui.state.status === 'joined';
  return <button className="chat-voice" type="button" onClick={ui.action} disabled={ui.state.status === 'joining'}
    title={joined ? '声音设置' : '加入公共语音'} aria-label={joined ? '管理公共语音' : '从大群聊加入语音'}>
    <Headphones size={17} />{joined && ui.state.members.length}
  </button>;
}

export function VoiceIndicator({ account, memberList = false }: { account?: string; memberList?: boolean }) {
  const ui = useContext(Context);
  if (!account || !ui || ui.state.status !== 'joined') return null;
  const entry = ui.state.members.find(m => m.accountId === account);
  if (!entry) return null;
  const speaking = ui.state.speaking.includes(entry.peer);
  if (memberList) return <button type="button" className="voice-member" onClick={ui.settings}>
    {speaking ? <AudioLines size={14} /> : <Headphones size={14} />}{speaking ? '发言中' : '语音中'}</button>;
  return <span className={'voice-seat' + (speaking ? ' is-speaking' : '')} role="img" aria-label={speaking ? '正在发言' : '已加入语音'}>
    {speaking ? <AudioLines size={15} /> : <Headphones size={13} />}
  </span>;
}

function VoiceSettings({ ui, call, members, device, selectDevice, close }: {
  ui: VoiceUI; call: PublicCall; members: RoomMember[]; device: string; selectDevice(id: string): void; close(): void;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const { state } = ui;
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    const refresh = () => { void media.enumerateDevices().then(list => setDevices(list.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default'))).catch(() => {}); };
    refresh();
    media.addEventListener?.('devicechange', refresh);
    return () => media.removeEventListener?.('devicechange', refresh);
  }, [state.mic]);
  return <Modal title="公共语音" onClose={close} footer={<>
    <button className="button button--danger" type="button" onClick={ui.exit}>退出语音</button>
    <button className="button button--primary" type="button" onClick={close}>完成</button></>}>
    <div className="voice-settings">
      <div className="voice-device"><MicButton ui={ui} />
        {state.canSpeak ? <select aria-label="选择麦克风" value={device} onChange={e => selectDevice(e.target.value)}>
          <option value="">系统默认麦克风</option>
          {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || '麦克风 ' + (i + 1)}</option>)}
        </select> : <span>未入座的观众可以收听</span>}
      </div>
      {state.error && <p role="status">{state.error}</p>}
      {state.blocked && <button className="button button--secondary" type="button" onClick={ui.resume}>点击恢复声音</button>}
      <h3>正在公聊 · {state.members.length} 人</h3>
      {state.members.map(({ peer, accountId }) => {
        const member = members.find(m => m.id === accountId);
        const listener = member && !member.storyteller && !member.seat;
        const who = member?.storyteller ? '说书人' : member?.seat ? member.seat + ' 号' : '观众';
        const label = who + ' · ' + (member?.name ?? '成员');
        const volume = state.volumes[peer] ?? 1;
        const mine = peer === state.self;
        return <div className="voice-person" key={peer}>
          <span className="voice-name" title={label}>{state.speaking.includes(peer) && <AudioLines size={15} />}{label}</span>
          {mine ? <small>我 · {!state.canSpeak ? '只听' : state.mic === 'on' ? '开麦中' : state.mic === 'opening' ? '开启中' : '已闭麦'}</small>
            : listener ? <small>只听</small> : <>
            <button type="button" aria-label={(volume ? '静音' : '恢复收听') + label} onClick={() => call.toggleVolume(peer)}>
              {volume ? <Volume2 size={17} /> : <VolumeX size={17} />}</button>
            <input aria-label={label + '的音量'} type="range" min="0" max="100" value={Math.round(volume * 100)}
              onChange={e => call.volume(peer, Number(e.target.value) / 100)} />
          </>}
        </div>;
      })}
      <p>音量和静音只影响你听到的声音。{state.canSpeak && '切换麦克风或切到后台会自动闭麦。'}</p>
      {members.some(m => m.aiControlled) && <p>AI 玩家只看文字，重要信息请同步到聊天室。</p>}
    </div>
  </Modal>;
}
