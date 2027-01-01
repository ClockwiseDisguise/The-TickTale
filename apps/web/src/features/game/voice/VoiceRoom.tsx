import { useCopy } from '../../../shared/i18n';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AudioLines, ChevronRight, Headphones, LoaderCircle, LockKeyhole, Mic, MicOff, Moon, Phone, PhoneIncoming, PhoneOff, RotateCw, Volume2, VolumeX, X } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { voiceRoomAccess, type VoiceRoomAccess } from '@ticktale/protocol/voice';
import { http } from '../../../shared/network';
import { notify } from '../../../shared/ui/useToast';
import type { RoomMember, RoomSnapshot } from '../model';
import { VoiceCall, idle, type CallState } from './voiceCall';
import { useConversations } from './useConversations';
import './voice.css';

interface VoiceUI {
  state: CallState;
  privateVoice: ReturnType<typeof useConversations>;
  roomMembers: RoomMember[];
  blocked: boolean;
  mute(): void;
  action: () => void;
  exit: () => void;
  toggleMic: () => void;
  resume: () => void;
  waiting: boolean;
  connected: boolean;
  wasJoined: boolean;
  reconnecting: boolean;
  settings: () => void;
}
const Context = createContext<VoiceUI | null>(null);
const PairContext = createContext<{ pairs: [string,string][]; members: RoomMember[] }>({ pairs: [], members: [] });
const HostContext = createContext<{ paused: boolean; toggle(): Promise<void> } | null>(null);

export function RoomVoiceOptions({ dismiss }: { dismiss(): void }) {
  const { t } = useCopy();
  const voice = useContext(Context);
  const owner = useContext(HostContext);
  if (!voice && !owner) return null;
  return <section>
    <h3>{t('语音')}</h3>
    {voice && <button type="button" className="room-option" onClick={() => { dismiss(); voice.settings(); }}>
      <Volume2 size={16} />{t('声音设置')}<ChevronRight size={15} /></button>}
    <HostVoiceControl inMenu />
  </section>;
}

export function HostVoiceControl({ inMenu = false }: { inMenu?: boolean }) {
  const { t } = useCopy();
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
  const action = host.paused ? '恢复语音' : '暂停语音';
  const toggle = () => host.paused ? void change() : setConfirm(true);
  return <>
    {inMenu ? <button type="button" className="room-option table-avatar-switch" role="switch"
      aria-checked={!host.paused} title={action} disabled={busy} onClick={toggle}>
      <Headphones size={16} />{t('本房语音')}
      <span className="table-avatar-switch__track" aria-hidden="true"><span className="table-avatar-switch__thumb" /></span>
    </button> : <div className="voice-owner">
      <span><Headphones size={16} />{t('本房语音')}</span>
      <button className="button button--secondary" type="button" disabled={busy} onClick={toggle}>{action}</button>
    </div>}
    {confirm && !host.paused && <Modal title="暂停本房语音？" onClose={() => setConfirm(false)} dismissible={!busy}
      footer={<><button className="button button--ghost" disabled={busy} onClick={() => setConfirm(false)}>{t('取消')}</button>
        <button className="button button--danger" disabled={busy} onClick={change}>确认暂停</button></>}>
      <p>本桌公聊和语音私聊将断开，文字聊天和对局继续。恢复后需要各自重新加入。</p>
    </Modal>}
  </>;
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
  const [reconnecting, setReconnecting] = useState(false);
  const retryAfter = useRef(0);
  const retryPending = useRef(false);
  const call = useRef<VoiceCall | null>(null);
  const waiting = snapshot.phase === 'night' || (snapshot.phase === 'setup' && !!snapshot.rolesDealt);
  const connected = snapshot.network.connection === 'connected';
  const privateVoice = useConversations(roomId, enabled && connected && available && !waiting);
  const { privateId, send } = privateVoice;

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
      setState(idle);
      setReconnecting(false);
      setOpen(false);
    }
  }, [enabled, connected, waiting, available]);
  useEffect(() => { if (blocked) call.current?.mute(); }, [blocked]);
  useEffect(() => {
    const visibility = () => {
      const current = call.current;
      if (!current) return;
      if (document.hidden) return current.suspendForBackground();
      if (!enabled || !connected || !available || waiting || blocked || current.callId !== privateId) return current.mute();
      current.returnToForeground(device);
    };
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [enabled, connected, available, waiting, blocked, privateId, device]);
  useEffect(() => {
    const stop = () => call.current?.close();
    const modal = (event: FocusEvent) => {
      const panel = event.target instanceof Element && event.target.closest('dialog.modal[open]');
      if (panel && !panel.querySelector('.voice-settings')) call.current?.mute();
    };
    document.addEventListener('focusin', modal);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('focusin', modal);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [roomId]);

  const settings = () => setOpen(true);
  // Retry only a previously established public call, once, without restoring the microphone.
  useEffect(() => {
    if (!retryPending.current || !state.interrupted) return;
    retryPending.current = false;
    if (!connected || waiting || !available || !enabled || blocked || privateVoice.call || document.hidden ||
        Date.now() < retryAfter.current) return;
    setReconnecting(true);
    const timer = window.setTimeout(() => {
      if (document.hidden || call.current) { setReconnecting(false); return; }
      retryAfter.current = Date.now() + 30000;
      start();
    }, 1800);
    return () => { clearTimeout(timer); setReconnecting(false); };
  }, [state.status, state.interrupted, connected, waiting, available, enabled, blocked, privateVoice.call?.id]);
  function action() {
    if (!enabled || !available || !connected || waiting || blocked || privateId) return;
    if (state.status === 'joined') return settings();
    if (state.status === 'joining' || call.current) return;
    retryAfter.current = 0;
    start();
  }
  function start(callId?: string) {
    setReconnecting(false);
    const instance = new VoiceCall(next => {
      if (call.current !== instance) return;
      if (next.status === 'idle') {
        call.current = null;
        retryPending.current = !!next.interrupted;
        setOpen(false);
        if (callId && next.error) {
          void send({ action: 'end', callId }, true);
        }
      }
      if (next.status === 'joined') setWasJoined(true);
      setState(next);
    }, callId);
    call.current = instance;
    void instance.join(roomId);
  }
  // Start a fresh muted transport for each private call. Never reuse the public microphone.
  useEffect(() => {
    if (!privateId) {
      if (call.current?.callId) call.current.close();
      return;
    }
    call.current?.close();
    setOpen(false);
    setWasJoined(true);
    start(privateId);
    return () => { if (call.current?.callId === privateId) call.current.close(); };
  }, [privateId, roomId]);
  function toggleMic() {
    if (blocked || privateId !== call.current?.callId) return;
    if (state.mic === 'off') void call.current?.unmute(device);
    else call.current?.mute();
  }
  const value = enabled && available ? { state, action, toggleMic, settings, connected, waiting, wasJoined,
    privateVoice, blocked, reconnecting, roomMembers: snapshot.roomMembers, mute() { call.current?.mute(); },
    exit() {
      call.current?.close();
      setReconnecting(false);
      setState(idle);
      if (privateId) void send({ action: 'end', callId: privateId }, true);
      else setWasJoined(false);
    }, resume() { call.current?.resumeAudio(); },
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
    <PairContext.Provider value={{ members: snapshot.roomMembers,
      pairs: enabled && connected && !waiting ? privateVoice.pairs ?? access.pairs ?? [] : [] }}>
      <HostContext.Provider value={owner}>{children}</HostContext.Provider>
    </PairContext.Provider>
    {value && state.micRestored && <VoiceFeedback message={privateId ? '私聊已恢复开麦' : '公聊已恢复开麦'} />}
    {value && !open && state.error && connected && !waiting &&
      <VoiceFeedback key={state.error} message={state.interrupted ? '语音已断开，对局仍在线' : state.error} />}
    {value && open &&
      <VoiceSettings ui={value} call={call.current} members={snapshot.roomMembers} device={device}
        selectDevice={id => { call.current?.mute(); setDevice(id); }} close={() => setOpen(false)} />}
  </Context.Provider>;
}

function VoiceFeedback({ message }: { message: string }) {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setShow(false), 2800);
    return () => clearTimeout(timer);
  }, []);
  return show ? <div className="voice-feedback" role="status">{message}</div> : null;
}

const micStates = {
  off: { icon: MicOff, status: '已闭麦', action: '开麦' },
  opening: { icon: LoaderCircle, status: '开启中', action: '取消开麦' },
  on: { icon: Mic, status: '已开麦', action: '闭麦' },
};

function MicButton({ ui }: { ui: VoiceUI }) {
  const { t } = useCopy();
  const { mic, canSpeak } = ui.state;
  if (!canSpeak) return <span className="voice-listener"><Headphones size={16} />{t('只听')}</span>;
  const { icon: Icon, status, action } = micStates[mic];
  return <button type="button" className="voice-mic" aria-label={action} title={action} aria-pressed={mic === 'on'} onClick={ui.toggleMic}>
    <Icon size={17} className={mic === 'opening' ? 'spin' : undefined} />
    <span>{status}</span>
  </button>;
}

export function VoiceBar({ mobile = false }: { mobile?: boolean }) {
  const { t } = useCopy();
  const ui = useContext(Context);
  if (!ui) return null;
  const { state, waiting, connected, wasJoined } = ui;
  if (ui.privateVoice.privateId) return <PrivateVoicePanel mobile={mobile} />;
  const joining = state.status === 'joining' || ui.reconnecting;
  const joined = state.status === 'joined';
  const error = !joined && state.error;
  const label = error ? '重新连接语音' : wasJoined ? '回到公聊' : t('加入语音');
  return <div className="voice-strip" role="group" aria-label={t('公共语音')}>
    {!connected || waiting ? <span role="status"><Moon size={16} />{waiting ? mobile ? t('静音') : t('夜间静音') : t('离线')}</span>
      : joined ? <>
        <button type="button" className="voice-channel" aria-label={state.blocked ? t('恢复声音') : '公共语音设置'}
          title={state.blocked ? t('恢复声音') : '公聊 · ' + state.members.length + ' 人，点击调音或退出'}
          onClick={state.blocked ? ui.resume : ui.settings}>
          {state.blocked ? <><VolumeX size={17} />{t('恢复')}</> : <><Headphones size={17} />
            {!mobile && <strong>{t('公聊')}</strong>}<span>{state.members.length}<span className={mobile ? 'sr-only' : ''}> {t('人')}</span></span></>}
        </button>
        {state.canSpeak && <MicButton ui={ui} />}
        {!mobile && !state.canSpeak && <span className="voice-listener">{t('只听')}</span>}
      </> : joining ? <button type="button" aria-label={t('取消连接语音')} className="voice-progress" onClick={ui.exit}>
        <LoaderCircle className="spin" size={16} />{!mobile && (ui.reconnecting ? '重连中' : t('连接中'))}<X size={15} /></button>
      : <button type="button" onClick={ui.action} className="voice-join" aria-label={label} title={error || label}>
        {error ? <RotateCw size={16} /> : <Headphones size={17} />}{mobile ? error ? '重连' : wasJoined ? '回桌' : t('语音') : label}</button>}
  </div>;
}

export function InviteVoice({ targetId }: { targetId: string }) {
  const { t } = useCopy();
  const ui = useContext(Context);
  if (!ui || ui.waiting || !ui.connected) return null;
  const { privateVoice, roomMembers } = ui;
  const me = roomMembers.find(m => m.self);
  const other = roomMembers.find(m => m.id === targetId);
  if (!me?.seat || me.storyteller || !other?.seat || other.storyteller || other.self || other.aiControlled) return null;
  const busy = privateVoice.pairs?.some(p => p.includes(targetId));
  const stage = privateVoice.call?.otherId === targetId ? privateVoice.call.stage : undefined;
  if (stage === 'active') return <span className="chat-voice-active" role="status"><AudioLines size={14} />{t('私聊中')}</span>;
  const label = stage === 'connecting' ? t('连接中') :
    stage === 'outgoing' ? '等待接听' : stage === 'incoming' ? '来电' : busy ? '对方忙' : t('语音私聊');
  return <button type="button" className="chat-voice chat-voice--invite" aria-label={stage || busy ? label : '发起语音私聊'}
    title="接通后双方离开公聊，其他人可看到私聊座号"
    disabled={ui.blocked || !privateVoice.ready || !!privateVoice.call || busy}
    onClick={() => {
      ui.mute();
      void privateVoice.send({ action: 'invite', targetId });
    }}><Phone size={13} />{label}</button>;
}

export function PrivateVoicePanel({ invitationsOnly = false, mobile = false }: { invitationsOnly?: boolean; mobile?: boolean }) {
  const { t } = useCopy();
  const ui = useContext(Context);
  const call = ui?.privateVoice.call;
  if (!ui || !call) return null;
  const { send, privateId } = ui.privateVoice;
  const other = ui.roomMembers.find(m => m.id === call.otherId);
  const name = (other?.seat ? other.seat + ' 号 · ' : '') + (other?.name ?? t('玩家'));
  if (!privateId) {
    const incoming = call.stage === 'incoming';
    return <section className="voice-invitation" aria-label="语音私聊邀请" aria-live="polite">
      <div className="voice-invite-copy">
        <strong><PhoneIncoming size={16} /><span>{incoming ? name + ' 邀你私聊' : '等待 ' + name + ' 接听'}</span></strong>
        <small>接通后退出公聊并闭麦，全桌可见双方座号</small>
      </div>
      <div className="voice-invite-actions">
        <button type="button" onClick={() => void send({ action: 'end', callId: call.id })}>{incoming ? t('拒绝') : '取消邀请'}</button>
        {incoming && <button type="button" className="voice-answer" disabled={ui.blocked} onClick={() => {
          ui.mute();
          void send({ action: 'accept', callId: call.id });
        }}><Phone size={15} />{t('接听')}</button>}
      </div>
    </section>;
  }
  if (invitationsOnly) return null;
  const ready = call.stage === 'active' && ui.state.status === 'joined';
  return <div className="voice-strip voice-private" role="group" aria-label={t('语音私聊')}>
    <button className="voice-partner" type="button" disabled={!ready} onClick={ui.state.blocked ? ui.resume : ui.settings}
      title={name + ' · 私聊声音设置'} aria-label={ui.state.blocked ? '恢复私聊声音' : name + ' · 私聊声音设置'}>
      {mobile ? <>{!ready ? <LoaderCircle className="spin" size={16} /> : ui.state.blocked ? <VolumeX size={16} /> : <LockKeyhole size={15} />}
        {ui.state.blocked ? t('恢复') : other?.seat ? other.seat + '号' : '私聊'}</> :
        <><LockKeyhole size={15} /><span><strong>{name}</strong><small>{ready ? '私聊中 · 仅两人可听' : '正在连接私聊…'}</small></span></>}
    </button>
    {ready && <MicButton ui={ui} />}
    {!mobile && ui.state.blocked && <button type="button" onClick={ui.resume}>{t('恢复声音')}</button>}
    <button type="button" className="voice-hangup" onClick={ui.exit} aria-label={t('挂断私聊')}><PhoneOff size={16} />{!mobile && '挂断'}</button>
  </div>;
}

export function ChatVoice() {
  const { t } = useCopy();
  const ui = useContext(Context);
  if (!ui || ui.waiting || !ui.connected || ui.privateVoice.privateId) return null;
  const joined = ui.state.status === 'joined';
  return <button className="chat-voice" type="button" onClick={ui.action} disabled={ui.state.status === 'joining'}
    title={joined ? t('声音设置') : '加入公共语音'} aria-label={joined ? '管理公共语音' : '从大群聊加入语音'}>
    <Headphones size={17} />{joined && ui.state.members.length}
  </button>;
}

export function VoiceIndicator({ account, memberList = false }: { account?: string; memberList?: boolean }) {
  const { t } = useCopy();
  const ui = useContext(Context);
  const { pairs, members } = useContext(PairContext);
  const pair = pairs.find(p => account && p.includes(account));
  if (pair) {
    const other = members.find(m => m.id === (pair[0] === account ? pair[1] : pair[0]));
    const label = '与' + (other?.seat ? other.seat + ' 号' : other?.name ?? t('玩家')) + '私聊中';
    return memberList ? <span className="voice-pair"><Phone size={13} />{label}</span> :
      <span className="voice-seat is-private" role="img" aria-label={label} title={label}><Phone size={11} />{other?.seat}</span>;
  }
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
  ui: VoiceUI; call: VoiceCall | null; members: RoomMember[]; device: string; selectDevice(id: string): void; close(): void;
}) {
  const { t } = useCopy();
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
  const privateCall = !!ui.privateVoice.privateId;
  const joined = state.status === 'joined';
  const player = members.find(member => member.self);
  const input = joined ? state.canSpeak : !!(player?.storyteller || player?.seat);
  return <Modal title={privateCall ? t('语音私聊') : joined ? t('公共语音') : t('声音设置')} onClose={close} footer={<>
    {joined && <button className="button button--danger" type="button" onClick={ui.exit}>{privateCall ? t('挂断私聊') : '退出语音'}</button>}
    <button className="button button--primary" type="button" onClick={close}>{t('完成')}</button></>}>
    <div className="voice-settings">
      <div className="voice-device">{joined ? <MicButton ui={ui} /> : input && <span>{t('麦克风')}</span>}
        {input ? <select aria-label={t('选择麦克风')} value={device} onChange={e => selectDevice(e.target.value)}>
          <option value="">{t('系统默认麦克风')}</option>
          {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || '麦克风 ' + (i + 1)}</option>)}
        </select> : <span>{t('未入座的观众可以收听')}</span>}
      </div>
      {state.error && <p role="status">{state.error}</p>}
      {state.blocked && <button className="button button--secondary" type="button" onClick={ui.resume}>{t('点击恢复声音')}</button>}
      {!joined && <p>{ui.waiting ? t('夜间静音，天亮后可手动加入。') : t('加入语音后可以单独调节每位玩家的音量。')}{input && '每次加入时默认闭麦。'}</p>}
      {joined && <h3>{privateCall ? '仅你和对方能听见' : '正在公聊 · ' + state.members.length + ' 人'}</h3>}
      {call && joined && state.members.map(({ peer, accountId }) => {
        const member = members.find(m => m.id === accountId);
        const listener = member && !member.storyteller && !member.seat;
        const who = member?.storyteller ? t('说书人') : member?.seat ? member.seat + ' 号' : '观众';
        const label = who + ' · ' + (member?.name ?? t('成员'));
        const volume = state.volumes[peer] ?? 1;
        const mine = peer === state.self;
        return <div className="voice-person" key={peer}>
          <span className="voice-name" title={label}>{state.speaking.includes(peer) && <AudioLines size={15} />}{label}</span>
          {mine ? <small>我 · {state.canSpeak ? micStates[state.mic].status : t('只听')}</small>
            : listener ? <small>{t('只听')}</small> : <>
            <button type="button" aria-label={(volume ? t('静音') : '恢复收听') + label} onClick={() => call.toggleVolume(peer)}>
              {volume ? <Volume2 size={17} /> : <VolumeX size={17} />}</button>
            <input aria-label={label + '的音量'} type="range" min="0" max="100" value={Math.round(volume * 100)}
              onChange={e => call.volume(peer, Number(e.target.value) / 100)} />
          </>}
        </div>;
      })}
      {joined && <p>音量和静音只影响你听到的声音。{state.canSpeak && '切到后台会暂停收音，返回原通话时恢复之前的开麦状态。切换设备后需手动开麦。'}</p>}
      {members.some(m => m.aiControlled) && <p>AI 玩家只看文字，重要信息请同步到聊天室。</p>}
    </div>
  </Modal>;
}
