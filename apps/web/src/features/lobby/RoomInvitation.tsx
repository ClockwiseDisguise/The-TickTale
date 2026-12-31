import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, LogIn, UsersRound } from 'lucide-react';
import { ROOM_KEY_MAX_LENGTH } from '@ticktale/core';
import { roomInviteResponseSchema, type RoomInvitePreviewDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { readRoomInvite } from '../../shared/roomInviteLink';
import { remoteGuestProfile } from '../../shared/sessionApi';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { AuthForm } from '../account/AuthForms';
import { GuestNameField } from '../account/GuestEntry';
import { validateDisplayName } from '../account/validation';
import { joinRemoteRoom, previewRoomInvite } from './roomsApi';
import { useCountdown } from './useCountdown';
import { validateRoomKey } from './validation';

const expiredMessage = '邀请已失效，请向房主获取新链接';
const expired = (error: unknown) => error instanceof HttpFailure
  && ['invitation-not-available', 'room-not-found', 'room-closed'].includes(error.code ?? '');

export function RoomInvitation({ token, profile, activeRoom, onProfile, onEnterRoom, onResume, onRefreshActiveRoom, onManual, notify }: {
  token: string; profile: UserProfile | null; activeRoom: RoomEntry | null; notify: Notify;
  onProfile(profile: UserProfile): void; onEnterRoom(room: RoomEntry): void;
  onResume(): void; onRefreshActiveRoom(): Promise<RoomEntry | null>; onManual(): void;
}) {
  const [preview, setPreview] = useState<RoomInvitePreviewDto>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [roomKey, setRoomKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState<'login' | 'register'>();
  const [cooldown, setCooldown] = useState(0);
  const remaining = useCountdown(cooldown);
  useEffect(() => {
    if (!roomInviteResponseSchema.safeParse({ token }).success) { setError(expiredMessage); return; }
    let current = true;
    setError(''); setPreview(undefined);
    // 取消已在本轮卸载的预览，快速切换链接时只提交当前凭证。
    void Promise.resolve().then(() => current ? previewRoomInvite(token) : undefined)
      .then(room => { if (current && room) setPreview(room); })
      .catch(failure => {
        if (!current) return;
        setError(expired(failure) ? expiredMessage : failure instanceof HttpFailure ? failure.message : '暂时无法读取邀请，请稍后重试');
      });
    return () => { current = false; };
  }, [token, attempt]);

  const needsKey = preview?.hasKey && !preview.bypass;
  const loginRequired = (!profile || profile.guest) && preview && !preview.allowGuests;
  const valid = (profile || !validateDisplayName(name)) && (!needsKey || !validateRoomKey(roomKey));
  const unavailable = preview && (preview.status === 'playing' && !preview.canRequest ? '房间已开局，暂时无法加入'
    : preview.status !== 'lobby' && preview.status !== 'playing' ? expiredMessage : preview.memberCount >= preview.memberLimit ? '房间已满' : '');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview || unavailable || activeRoom || loginRequired || !valid || busy || remaining) return;
    setBusy(true); setError('');
    const current = () => readRoomInvite(location.hash) === token;
    try {
      const identity = profile ?? await remoteGuestProfile(name);
      if (!current()) return;
      if (!profile) onProfile(identity);
      const room = await joinRemoteRoom(identity, preview.id, needsKey ? roomKey : undefined, token);
      if (current()) onEnterRoom(room);
    } catch (failure) {
      if (!current()) return;
      if (expired(failure)) { setPreview(undefined); setRoomKey(''); setError(expiredMessage); return; }
      if (!(failure instanceof HttpFailure)) { setError('暂时无法加入，请稍后重试'); return; }
      if (failure.code === 'guest-not-allowed') { setPreview({ ...preview, allowGuests: false }); return; }
      if (failure.code === 'room-key-required' || failure.code === 'wrong-room-key') {
        setPreview({ ...preview, hasKey: true });
        setRoomKey('');
        requestAnimationFrame(() => document.getElementById('invite-room-key')?.focus());
      }
      if (failure.code === 'join-cooldown' || failure.code === 'room-key-cooldown') {
        setCooldown(Date.now() + (failure.retryAfterMs ?? 60_000));
      }
      if (failure.code === 'active-room') await onRefreshActiveRoom();
      setError(failure.code === 'room-started' ? '房间已开局，暂时无法加入' : failure.message);
    } finally { setBusy(false); }
  }

  // 登录与邀请共用一个地址，不把凭证写进历史状态、会话缓存或注册参数。
  if (auth) return <AuthForm registration={auth === 'register'} onNavigate={setAuth} notify={notify}
    onBackToInvite={() => setAuth(undefined)} onLogin={account => {
      onProfile(account); setAuth(undefined); setAttempt(value => value + 1);
    }} />;

  return <section className="auth-scene room-invitation"><div className="auth-form-wrap"><div className="auth-form-body">
    <p className="eyebrow">房间邀请</p>
    <h1 className="auth-title">{preview?.title ?? '加入同伴的圆桌'}</h1>
    {preview && <p className="room-invitation__summary"><UsersRound size={18} />{preview.memberCount} / {preview.memberLimit} 人
      {preview.bypass && <span>免密邀请</span>}</p>}
    <form className="form-grid auth-form" onSubmit={submit} noValidate>
      {!preview && !error && <p role="status">正在读取邀请…</p>}
      {activeRoom ? <>
        <p>{activeRoom.id === preview?.id ? '你已在这间房间中。' : `你有一场未结束的对局，${activeRoom.title} · 房间 ${activeRoom.id}`}</p>
        <button type="button" className="button button--primary" onClick={onResume}>返回已有房间<ArrowRight size={16} /></button>
      </> : unavailable ? <p role="alert" className="inline-error">{unavailable}</p> : preview && <>
        {preview.status === 'playing' && <p>对局正在进行。加入后可旁观或申请成为旅行者。</p>}
        {loginRequired ? <p className="inline-error" role="alert">房主已暂停接收新游客，请登录账号后加入。</p> : <>
          {!profile && <GuestNameField value={name} onChange={value => { setName(value); setError(''); }} />}
          {needsKey && <Field label="房间密钥" error={roomKey ? validateRoomKey(roomKey) : undefined}>
            <PasswordInput id="invite-room-key" name="roomKey" autoComplete="off" value={roomKey} maxLength={ROOM_KEY_MAX_LENGTH}
              placeholder="填写房主提供的密钥" onChange={event => { setRoomKey(event.target.value); setError(''); }} />
          </Field>}
          <button type="submit" className="button button--primary button--wide auth-submit" disabled={!valid || busy || remaining > 0}>
            {remaining ? `${remaining} 秒后重试` : busy ? '正在加入…' : profile ? '加入房间' : '游客加入'}<ArrowRight size={18} />
          </button>
        </>}
        {(!profile || profile.guest) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => setAuth('login')}>
          <LogIn size={16} />登录账号
        </button>}
      </>}
      {error && !activeRoom && <p role="alert" className="inline-error">{error}</p>}
      {((!preview && error) || unavailable) && !activeRoom && <>
        {error !== expiredMessage && unavailable !== expiredMessage && <button type="button" className="button button--secondary" onClick={() => setAttempt(value => value + 1)}>刷新邀请</button>}
        <button type="button" className="text-button" onClick={onManual}>手动输入房号<ArrowRight size={16} /></button>
      </>}
    </form>
  </div></div></section>;
}
