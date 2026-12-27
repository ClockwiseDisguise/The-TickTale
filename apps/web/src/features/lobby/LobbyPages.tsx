import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ROOM_CODE_LENGTH, ROOM_KEY_MAX_LENGTH, ROOM_TITLE_MAX_CODE_POINTS, ROOM_KEY_MIN_LENGTH } from '@ticktale/core';
import { ArrowLeft, ArrowRight, BookOpen, BookOpenText, Check, Copy, DoorOpen, KeyRound, LoaderCircle, Share2, ShieldCheck, VenetianMask } from 'lucide-react';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { EntryCard } from '../../shared/ui/EntryCard';
import { Field } from '../../shared/ui/Field';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { Modal } from '../../shared/ui/Modal';
import { RoomEntrySteps } from '../../shared/ui/RoomEntrySteps';
import { HttpFailure } from '../../shared/network';
import { hasPreviousView } from '../../shared/viewHistory';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { useCountdown } from './useCountdown';
import { joinFailureState, validateRoomCode, validateRoomKey, validateRoomTitle } from './validation';
import { createRemoteRoom, joinRemoteRoom } from './roomsApi';
import { DoorStairwell } from '../../shared/ui/icons';
import { RoomInviteDialog } from '../game/room/RoomInviteDialog';
import { remoteGuestProfile } from '../../shared/sessionApi';
import { GuestNameField } from '../account/GuestEntry';
import { validateDisplayName } from '../account/validation';

export { ClockLobby as LobbyHome } from './ClockLobby';
export function IdentityPage({ onNavigate, onBack, guest, guestName, onLogout, activeRoom, onResume }: {
  onNavigate: (page: 'create' | 'join') => void; onBack(): void;
  guest?: boolean; guestName?: string; onLogout?(): void; activeRoom?: RoomEntry | null; onResume?(): void;
}) {
  return <main className="account-main identity-page">
    <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回上一页</button>
    <div className="center-heading"><h1>{guest ? '游客联机' : '选择入座方式'}</h1>
      {guestName && !activeRoom && <p>当前昵称为「{guestName}」 <button type="button" className="text-button" onClick={onLogout}>退出游客联机</button></p>}
      {!guest && <p>开设一间新房主持对局，或凭房号加入同伴的圆桌。</p>}
    </div>
    {activeRoom ? <aside className="resume-banner">
      <div><strong>你的故事还没有结束</strong><p>{activeRoom.title} · 房间 {activeRoom.id}</p></div>
      <button type="button" className="button button--primary" onClick={onResume}>返回房间<ArrowRight size={16} /></button>
    </aside> : <div className="identity-cards">
      <EntryCard variant="storyteller" icon={BookOpenText} title="创建房间" description={guest ? '担任说书人，主持真人局' : '亲自担任说书人，或交由 AI 主持'}
        details={['执掌魔典，主导昼夜流转', guest ? '选择内置剧本或临时剧本' : '交由 AI 主持，亲自入座推理', '分享房号或邀请链接']}
        action="创建新房间" onClick={() => onNavigate('create')} />
      <EntryCard variant="player" icon={VenetianMask} title="加入房间" description="凭房号加入同伴的房间"
        details={['输入六位房间 ID 定位对局', '房主设置了密钥时需验证', '在对话与投票中分辨真伪']}
        action="加入已有房间" onClick={() => onNavigate('join')} />
    </div>}
    <p className="identity-note"><ShieldCheck size={15} />房号、密钥与邀请链接仅分享给本局同伴。</p>
  </main>;
}

export function RoomForm({ creating, profile, onProfile, onLogin, onNavigate, onEnterRoom, onResume, onRefreshActiveRoom, activeRoom, notify }: {
  creating: boolean; profile: UserProfile | null; onProfile?(next: UserProfile): void; onLogin?(): void;
  onNavigate(page: 'identity'): void; onEnterRoom(room: RoomEntry): void; onResume(): void;
  onRefreshActiveRoom?(): Promise<RoomEntry | null>; activeRoom?: RoomEntry | null; notify: Notify;
}) {
  const [values, setValues] = useState({ title: '', code: '', key: '' });
  const [name, setName] = useState('');
  const [keyEnabled, setKeyEnabled] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [hasActive, setHasActive] = useState(false);
  const [cooldown, setCooldown] = useState<{ code: string; until: number }>({ code: '', until: 0 });
  const [created, setCreated] = useState<RoomEntry | null>(null);
  const [copied, setCopied] = useState(false);
  const remaining = useCountdown(cooldown.code === values.code ? cooldown.until : 0);
  const [redirectAt, setRedirectAt] = useState(0);
  const redirectRemaining = useCountdown(redirectAt);
  useEffect(() => { if (!created || !redirectAt) return; const timer = setTimeout(() => { setRedirectAt(0); onEnterRoom(created); }, Math.max(0, redirectAt - Date.now())); return () => clearTimeout(timer); }, [created, redirectAt, onEnterRoom]);
  const getError = (field: 'title' | 'code' | 'key', value: string) => field === 'title' ? validateRoomTitle(value) : field === 'code' ? validateRoomCode(value) : (keyEnabled || value) ? validateRoomKey(value) : undefined;
  const valid = (profile || !validateDisplayName(name))
    && !getError(creating ? 'title' : 'code', creating ? values.title : values.code) && !getError('key', values.key);
  const change = (field: 'title' | 'code' | 'key', value: string) => { setValues(current => ({ ...current, [field]: value })); setErrors(current => ({ ...current, [field]: undefined })); setGlobalError(''); setHasActive(false); };
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!valid || busy || remaining) return;
    setBusy(true); setGlobalError('');
    try {
      const identity = profile ?? await remoteGuestProfile(name);
      if (!profile) onProfile?.(identity);
      const room = creating ? await createRemoteRoom(identity, values.title, keyEnabled ? values.key : undefined) : await joinRemoteRoom(identity, values.code, values.key || undefined);
      setValues(current => ({ ...current, key: '' }));
      if (creating) { setCreated(room); setRedirectAt(Date.now() + 5000); } else onEnterRoom(room);
    } catch (error) {
      const failure = error instanceof HttpFailure ? error : new HttpFailure(error instanceof Error ? error.message : '网络异常，请检查网络后重试', 0, 'network');
      if (failure.code === 'room-key-required' || (failure.code === 'wrong-room-key' && !values.key)) setGlobalError('这个房间需要密钥，请向房主获取。');
      else if (['wrong-room-key', 'room-not-found', 'join-cooldown', 'room-key-cooldown', 'active-room', 'invalid-room', 'guest-not-allowed', 'room-full', 'room-started', 'banned'].includes(failure.code ?? '')) setGlobalError(failure.message);
      else notify(failure.message, 'error');
      if (!creating) { const next = joinFailureState(failure.code ?? 'network', values); setValues(current => ({ ...current, code: next.code, key: next.key })); if (next.focus) requestAnimationFrame(() => document.getElementById(`room-${next.focus}`)?.focus()); }
      if ((failure.code === 'join-cooldown' || failure.code === 'room-key-cooldown')) setCooldown({ code: values.code, until: Date.now() + (failure.retryAfterMs ?? 60_000) });
      if (failure.code === 'active-room') { setHasActive(true); await onRefreshActiveRoom?.(); }
    } finally { setBusy(false); }
  }
  function enterCreated(room: RoomEntry) { setRedirectAt(0); onEnterRoom(room); }
  return <main className="account-main room-entry-page">
    <button type="button" className="back-link" onClick={() => { if (hasPreviousView()) history.back(); else onNavigate('identity'); }}><ArrowLeft size={16} />返回进入方式</button>
    <div className="room-entry-layout">
      <div className="room-entry-copy">
        <span className="eyebrow">{creating ? 'SET THE SCENE' : 'YOUR SEAT AWAITS'}</span>
        <h1>{creating ? '开设今夜的房间。' : '圆桌虚位以待。'}</h1>
        <p>{creating ? '为房间命名，创建后即可分享邀请链接。' : '输入同伴提供的六位房间 ID。房主设置了密钥时，请一并填写。'}</p>
        <div className="room-entry-emblem">{creating ? <BookOpenText size={115} strokeWidth={.75} /> : <DoorOpen size={115} strokeWidth={.75} />}</div>
        <RoomEntrySteps flow={creating ? 'create' : 'join'} current="room" />
      </div>
      <section className="room-entry-form panel">
        <div className="room-entry-form__header">
          {creating ? <BookOpen size={25} /> : <DoorStairwell size={25} />}
          <div><h2>{creating ? '创建房间' : '加入房间'}</h2><p>{creating ? '创建后你将作为说书人进入房间' : '加入后在房间中选择玩家座位'}</p></div>
        </div>
        <form className="form-grid" onSubmit={submit} noValidate>
          {!profile && <GuestNameField value={name} onChange={setName} />}
          {creating ? <>
            <Field label="房间名称" error={errors.title} hint={`1–${ROOM_TITLE_MAX_CODE_POINTS} 个字符`}>
              <input name="title" value={values.title} maxLength={ROOM_TITLE_MAX_CODE_POINTS} placeholder="例如：周五晚暗流局" onChange={event => change('title', event.target.value)} onBlur={() => setErrors(current => ({ ...current, title: getError('title', values.title) }))} autoFocus={!!profile && allowPageAutoFocus()} />
            </Field>
            <div className="room-key-option">
              <label htmlFor="room-key-toggle">设置房间密钥</label>
              <button type="button" id="room-key-toggle" className="settings-switch" role="switch" aria-checked={keyEnabled}
                disabled={busy} onClick={() => { setKeyEnabled(!keyEnabled); change('key', ''); }}>
                <span className="settings-switch__track" aria-hidden="true"><span className="settings-switch__thumb" /></span>
              </button>
            </div>
            {!keyEnabled && <p className="muted">知道房号的人都可以加入。房间不会出现在公开列表中。</p>}
          </> : <Field label="房间 ID" error={errors.code} hint="同伴提供的 6 位数字">
            <input id="room-code" name="code" value={values.code} maxLength={ROOM_CODE_LENGTH} inputMode="numeric" autoComplete="off" placeholder={`输入 ${ROOM_CODE_LENGTH} 位房间 ID`} onChange={event => change('code', event.target.value)} onBlur={() => setErrors(current => ({ ...current, code: getError('code', values.code) }))} autoFocus={!!profile && allowPageAutoFocus()} />
          </Field>}
          {(!creating || keyEnabled) && <Field label="房间密钥" error={errors.key} hint={creating ? `${ROOM_KEY_MIN_LENGTH}–${ROOM_KEY_MAX_LENGTH} 位字母、数字或常用符号` : '房主未设置密钥时可留空'}>
            <PasswordInput id="room-key" name="key" value={values.key} autoComplete="off" maxLength={ROOM_KEY_MAX_LENGTH}
              placeholder={creating ? '设置房间密钥' : '输入房间密钥'} onChange={event => change('key', event.target.value)}
              onBlur={() => setErrors(current => ({ ...current, key: getError('key', values.key) }))} />
          </Field>}
          {globalError && <p className="inline-error" role="alert">{globalError}</p>}
          {hasActive && <p className="room-form-note">{activeRoom && <span>{activeRoom.title} · 房间 {activeRoom.id}</span>}<button type="button" className="text-button" onClick={onResume}>前往已有房间<ArrowRight size={15} /></button></p>}
          <button type="submit" className="button button--primary button--wide" disabled={!valid || busy || remaining > 0}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <KeyRound size={17} />}
            {remaining ? `${remaining} 秒后重试` : busy ? (creating ? '正在创建…' : '正在加入…') : creating ? '创建房间' : profile ? '加入房间' : '游客加入'}
            {!busy && !remaining && <ArrowRight size={17} />}
          </button>
          {(!profile || profile.guest) && <button type="button" className="button button--secondary" disabled={busy} onClick={onLogin}>登录账号</button>}
        </form>
        <p className="room-form-note"><ShieldCheck size={15} />请仅向本局同伴分享房间信息。</p>
      </section>
    </div>
    {created && (sharing ? <RoomInviteDialog roomId={created.id} onClose={() => setSharing(false)} />
      : <Modal title="房间创建成功！" onClose={() => enterCreated(created)} dismissible={false} footer={<>
        <button type="button" className="button button--secondary" onClick={() => { setRedirectAt(0); setSharing(true); }}><Share2 size={16} />邀请</button>
        <button type="button" className="button button--primary" onClick={() => enterCreated(created)}>进入房间<ArrowRight size={16} /></button>
      </>}>
        <p className="muted">{keyEnabled ? '同伴凭房号和密钥即可加入，也可以发送免密邀请。' : '同伴凭房号或邀请链接即可加入。'}</p>
        <div className="created-room-code">
          <span>房间 ID</span><strong>{created.id}</strong>
          <button className="button button--secondary" type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(created.id); setCopied(true); }
            catch { notify('复制失败，请手动选择房间 ID 复制', 'error'); }
          }}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '已复制' : '复制房间 ID'}</button>
        </div>
        <p className="muted">{redirectAt ? `${redirectRemaining} 秒后自动进入房间。` : '进入房间后即可开始准备。'}</p>
      </Modal>)}
  </main>;
}
