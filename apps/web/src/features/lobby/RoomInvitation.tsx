import { errorText, useCopy } from '../../shared/i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, LogIn, UsersRound } from 'lucide-react';
import { ROOM_KEY_MAX_LENGTH } from '@ticktale/core';
import { roomInviteResponseSchema, type RoomInvitePreviewDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { readRoomInvite } from '../../shared/roomInviteLink';
import { remoteGuestProfile } from '../../shared/sessionApi';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { LocalSettingsButton } from '../../shared/ui/LanguageSettings';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { AuthForm } from '../account/AuthForms';
import { GuestNameField } from '../account/GuestEntry';
import { validateDisplayName } from '../account/validation';
import { joinRemoteRoom, previewRoomInvite } from './roomsApi';
import { useCountdown } from './useCountdown';
import { validateRoomKey } from './validation';

const expired = (error: unknown) => error instanceof HttpFailure
  && ['invitation-not-available', 'room-not-found', 'room-closed'].includes(error.code ?? '');

export function RoomInvitation({ token, profile, activeRoom, onProfile, onEnterRoom, onResume, onRefreshActiveRoom, onManual, notify }: {
  token: string; profile: UserProfile | null; activeRoom: RoomEntry | null; notify: Notify;
  onProfile(profile: UserProfile): void; onEnterRoom(room: RoomEntry): void;
  onResume(): void; onRefreshActiveRoom(): Promise<RoomEntry | null>; onManual(): void;
}) {
  const copy = useCopy();
  const { common, invite } = copy;
  const [preview, setPreview] = useState<RoomInvitePreviewDto>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<HttpFailure | 'expired' | 'failed' | 'joinFailed' | 'started'>();
  const [name, setName] = useState('');
  const [roomKey, setRoomKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [auth, setAuth] = useState<'login' | 'register'>();
  const [cooldown, setCooldown] = useState(0);
  const remaining = useCountdown(cooldown);
  useEffect(() => {
    if (!roomInviteResponseSchema.safeParse({ token }).success) { setError('expired'); return; }
    let current = true;
    setError(undefined); setPreview(undefined);
    // 取消已在本轮卸载的预览，快速切换链接时只提交当前凭证。
    void Promise.resolve().then(() => current ? previewRoomInvite(token) : undefined)
      .then(room => { if (current && room) setPreview(room); })
      .catch(failure => {
        if (!current) return;
        setError(expired(failure) ? 'expired' : failure instanceof HttpFailure ? failure : 'failed');
      });
    return () => { current = false; };
  }, [token, attempt]);

  const needsKey = preview?.hasKey && !preview.bypass;
  const loginRequired = (!profile || profile.guest) && preview && !preview.allowGuests;
  const valid = (profile || !validateDisplayName(name)) && (!needsKey || !validateRoomKey(roomKey));
  const closed = preview && preview.status !== 'lobby' && preview.status !== 'playing';
  const unavailable = preview && (preview.status === 'playing' && !preview.canRequest ? common.roomStarted
    : closed ? invite.expired : preview.memberCount >= preview.memberLimit ? common.roomFull : '');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview || unavailable || activeRoom || loginRequired || !valid || busy || remaining) return;
    setBusy(true); setError(undefined);
    const current = () => readRoomInvite(location.hash) === token;
    try {
      const identity = profile ?? await remoteGuestProfile(name);
      if (!current()) return;
      if (!profile) onProfile(identity);
      const room = await joinRemoteRoom(identity, preview.id, needsKey ? roomKey : undefined, token);
      if (current()) onEnterRoom(room);
    } catch (failure) {
      if (!current()) return;
      if (expired(failure)) { setPreview(undefined); setRoomKey(''); setError('expired'); return; }
      if (!(failure instanceof HttpFailure)) { setError('joinFailed'); return; }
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
      setError(failure.code === 'room-started' ? 'started' : failure);
    } finally { setBusy(false); }
  }

  // 登录与邀请共用一个地址，不把凭证写进历史状态、会话缓存或注册参数。
  if (auth) return <AuthForm registration={auth === 'register'} onNavigate={setAuth} notify={notify}
    onBackToInvite={() => setAuth(undefined)} onLogin={account => {
      onProfile(account); setAuth(undefined); setAttempt(value => value + 1);
    }} />;

  return <section className="auth-scene room-invitation"><div className="auth-form-wrap"><div className="auth-form-body">
    <p className="eyebrow">{invite.title}</p>
    <h1 className="auth-title">{preview?.title ?? invite.join}</h1>
    {preview && <p className="room-invitation__summary"><UsersRound size={18} />{invite.members(preview.memberCount, preview.memberLimit)}
      {preview.bypass && <span>{invite.bypass}</span>}</p>}
    <form className="form-grid auth-form" onSubmit={submit} noValidate>
      {!preview && !error && <p role="status">{invite.loading}</p>}
      {activeRoom ? <>
        <p>{activeRoom.id === preview?.id ? invite.alreadyJoined : invite.active(activeRoom.title, activeRoom.id)}</p>
        <button type="button" className="button button--primary" onClick={onResume}>{invite.resume}<ArrowRight size={16} /></button>
      </> : unavailable ? <p role="alert" className="inline-error">{unavailable}</p> : preview && <>
        {preview.status === 'playing' && <p>{invite.playing}</p>}
        {loginRequired ? <p className="inline-error" role="alert">{common.guestBlocked}</p> : <>
          {!profile && <GuestNameField value={name} onChange={value => { setName(value); setError(undefined); }} />}
          {needsKey && <Field label={common.key} error={roomKey ? validateRoomKey(roomKey) : undefined}>
            <PasswordInput id="invite-room-key" name="roomKey" autoComplete="off" value={roomKey} maxLength={ROOM_KEY_MAX_LENGTH}
              placeholder={invite.keyPlaceholder} onChange={event => { setRoomKey(event.target.value); setError(undefined); }} />
          </Field>}
          <button type="submit" className="button button--primary button--wide auth-submit" disabled={!valid || busy || remaining > 0}>
            {remaining ? common.retryAfter(remaining) : busy ? common.joining : profile ? common.join : common.joinGuest}<ArrowRight size={18} />
          </button>
        </>}
        {(!profile || profile.guest) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => setAuth('login')}>
          <LogIn size={16} />{common.loginAccount}
        </button>}
      </>}
      {error && !activeRoom && <p role="alert" className="inline-error">{error instanceof HttpFailure ? errorText(error, copy) : error === 'started' ? common.roomStarted : invite[error]}</p>}
      {((!preview && error) || unavailable) && !activeRoom && <>
        {error !== 'expired' && !closed && <button type="button" className="button button--secondary" onClick={() => setAttempt(value => value + 1)}>{invite.refresh}</button>}
        <button type="button" className="text-button" onClick={onManual}>{invite.manual}<ArrowRight size={16} /></button>
      </>}
    </form>
    {(!profile || profile.guest) && <div className="room-invitation__settings"><LocalSettingsButton /></div>}
  </div></div></section>;
}
