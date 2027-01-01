import { errorText, useCopy } from '../../shared/i18n';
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
  const { common, room } = useCopy();
  return <main className="account-main identity-page">
    <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />{common.back}</button>
    <div className="center-heading"><h1>{guest ? room.guest : room.choice}</h1>
      {guestName && !activeRoom && <p>{room.name(guestName)} <button type="button" className="text-button" onClick={onLogout}>{room.endGuest}</button></p>}
      {!guest && <p>{room.intro}</p>}
    </div>
    {activeRoom ? <aside className="resume-banner">
      <div><strong>{common.ongoing}</strong><p>{activeRoom.title} · {common.roomId(activeRoom.id)}</p></div>
      <button type="button" className="button button--primary" onClick={onResume}>{common.returnToRoom}<ArrowRight size={16} /></button>
    </aside> : <div className="identity-cards">
      <EntryCard variant="storyteller" icon={BookOpenText} title={common.create} description={guest ? room.hostGuest : room.host}
        details={[room.grimoire, guest ? room.script : room.takeSeat, room.share]}
        action={room.createNew} onClick={() => onNavigate('create')} />
      <EntryCard variant="player" icon={VenetianMask} title={common.join} description={room.joinWithId}
        details={[room.idInstructions, room.passwordInstructions, room.discuss]}
        action={room.joinExisting} onClick={() => onNavigate('join')} />
    </div>}
    <p className="identity-note"><ShieldCheck size={15} />{room.privacy}</p>
  </main>;
}

export function RoomForm({ creating, profile, onProfile, onLogin, onNavigate, onEnterRoom, onResume, onRefreshActiveRoom, activeRoom, notify }: {
  creating: boolean; profile: UserProfile | null; onProfile?(next: UserProfile): void; onLogin?(): void;
  onNavigate(page: 'identity'): void; onEnterRoom(room: RoomEntry): void; onResume(): void;
  onRefreshActiveRoom?(): Promise<RoomEntry | null>; activeRoom?: RoomEntry | null; notify: Notify;
}) {
  const copy = useCopy();
  const { common, room } = copy;
  const [values, setValues] = useState({ title: '', code: '', key: '' });
  const [name, setName] = useState('');
  const [keyEnabled, setKeyEnabled] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<keyof typeof values, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [globalError, setGlobalError] = useState<HttpFailure | 'key-required'>();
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
  const change = (field: 'title' | 'code' | 'key', value: string) => { setValues(current => ({ ...current, [field]: value })); setTouched(current => ({ ...current, [field]: false })); setGlobalError(undefined); setHasActive(false); };
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!valid || busy || remaining) return;
    setBusy(true); setGlobalError(undefined);
    try {
      const identity = profile ?? await remoteGuestProfile(name);
      if (!profile) onProfile?.(identity);
      const entry = creating ? await createRemoteRoom(identity, values.title, keyEnabled ? values.key : undefined) : await joinRemoteRoom(identity, values.code, values.key || undefined);
      setValues(current => ({ ...current, key: '' }));
      if (creating) { setCreated(entry); setRedirectAt(Date.now() + 5000); } else onEnterRoom(entry);
    } catch (error) {
      const failure = error instanceof HttpFailure ? error : new HttpFailure(error instanceof Error ? error.message : common.networkError, 0, 'network');
      if (failure.code === 'room-key-required' || (failure.code === 'wrong-room-key' && !values.key)) setGlobalError('key-required');
      else if (['wrong-room-key', 'room-not-found', 'join-cooldown', 'room-key-cooldown', 'active-room', 'invalid-room', 'guest-not-allowed', 'room-full', 'room-started', 'banned'].includes(failure.code ?? '')) setGlobalError(failure);
      else notify(errorText(failure), 'error');
      if (!creating) { const next = joinFailureState(failure.code ?? 'network', values); setValues(current => ({ ...current, code: next.code, key: next.key })); if (next.focus) requestAnimationFrame(() => document.getElementById(`room-${next.focus}`)?.focus()); }
      if ((failure.code === 'join-cooldown' || failure.code === 'room-key-cooldown')) setCooldown({ code: values.code, until: Date.now() + (failure.retryAfterMs ?? 60_000) });
      if (failure.code === 'active-room') { setHasActive(true); await onRefreshActiveRoom?.(); }
    } finally { setBusy(false); }
  }
  function enterCreated(room: RoomEntry) { setRedirectAt(0); onEnterRoom(room); }
  return <main className="account-main room-entry-page">
    <button type="button" className="back-link" onClick={() => onNavigate('identity')}><ArrowLeft size={16} />{room.back}</button>
    <div className="room-entry-layout">
      <div className="room-entry-copy">
        <span className="eyebrow">{creating ? 'SET THE SCENE' : 'YOUR SEAT AWAITS'}</span>
        <h1>{creating ? room.createTitle : room.joinTitle}</h1>
        <p>{creating ? room.createIntro : room.joinIntro}</p>
        <div className="room-entry-emblem">{creating ? <BookOpenText size={115} strokeWidth={.75} /> : <DoorOpen size={115} strokeWidth={.75} />}</div>
        <RoomEntrySteps flow={creating ? 'create' : 'join'} current="room" />
      </div>
      <section className="room-entry-form panel">
        <div className="room-entry-form__header">
          {creating ? <BookOpen size={25} /> : <DoorStairwell size={25} />}
          <div><h2>{creating ? common.create : common.join}</h2><p>{creating ? room.createHint : room.joinHint}</p></div>
        </div>
        <form className="form-grid" onSubmit={submit} noValidate>
          {!profile && <GuestNameField value={name} onChange={setName} />}
          {creating ? <>
            <Field label={room.roomName} error={touched.title ? getError('title', values.title) : undefined} hint={room.length(ROOM_TITLE_MAX_CODE_POINTS)}>
              <input name="title" value={values.title} maxLength={ROOM_TITLE_MAX_CODE_POINTS} placeholder={room.placeholder} onChange={event => change('title', event.target.value)} onBlur={() => setTouched(current => ({ ...current, title: true }))} autoFocus={!!profile && allowPageAutoFocus()} />
            </Field>
            <div className="room-key-option">
              <label htmlFor="room-key-toggle">{room.setKey}</label>
              <button type="button" id="room-key-toggle" className="settings-switch" role="switch" aria-checked={keyEnabled}
                disabled={busy} onClick={() => { setKeyEnabled(!keyEnabled); change('key', ''); }}>
                <span className="settings-switch__track" aria-hidden="true"><span className="settings-switch__thumb" /></span>
              </button>
            </div>
            {!keyEnabled && <p className="muted">{room.openAccess}</p>}
          </> : <Field label={common.code} error={touched.code ? getError('code', values.code) : undefined} hint={room.codeHint}>
            <input id="room-code" name="code" value={values.code} maxLength={ROOM_CODE_LENGTH} inputMode="numeric" autoComplete="off" placeholder={room.codePlaceholder(ROOM_CODE_LENGTH)} onChange={event => change('code', event.target.value)} onBlur={() => setTouched(current => ({ ...current, code: true }))} autoFocus={!!profile && allowPageAutoFocus()} />
          </Field>}
          {(!creating || keyEnabled) && <Field label={common.key} error={touched.key ? getError('key', values.key) : undefined} hint={creating ? room.keyHint(ROOM_KEY_MIN_LENGTH, ROOM_KEY_MAX_LENGTH) : room.keyOptional}>
            <PasswordInput id="room-key" name="key" value={values.key} autoComplete="off" maxLength={ROOM_KEY_MAX_LENGTH}
              placeholder={creating ? room.setKey : room.keyPlaceholder} onChange={event => change('key', event.target.value)}
              onBlur={() => setTouched(current => ({ ...current, key: true }))} />
          </Field>}
          {globalError && <p className="inline-error" role="alert">{globalError === 'key-required' ? common.keyRequired : errorText(globalError, copy)}</p>}
          {hasActive && <p className="room-form-note">{activeRoom && <span>{activeRoom.title} · {common.roomId(activeRoom.id)}</span>}<button type="button" className="text-button" onClick={onResume}>{room.goToRoom}<ArrowRight size={15} /></button></p>}
          <button type="submit" className="button button--primary button--wide" disabled={!valid || busy || remaining > 0}>
            {busy ? <LoaderCircle className="spin" size={17} /> : <KeyRound size={17} />}
            {remaining ? common.retryAfter(remaining) : busy ? (creating ? room.creating : common.joining) : creating ? common.create : profile ? common.join : common.joinGuest}
            {!busy && !remaining && <ArrowRight size={17} />}
          </button>
          {(!profile || profile.guest) && <button type="button" className="button button--secondary" disabled={busy} onClick={onLogin}>{common.loginAccount}</button>}
        </form>
        <p className="room-form-note"><ShieldCheck size={15} />{room.note}</p>
      </section>
    </div>
    {created && (sharing ? <RoomInviteDialog roomId={created.id} onClose={() => setSharing(false)} />
      : <Modal title={room.created} onClose={() => enterCreated(created)} dismissible={false} footer={<>
        <button type="button" className="button button--secondary" onClick={() => { setRedirectAt(0); setSharing(true); }}><Share2 size={16} />{room.invite}</button>
        <button type="button" className="button button--primary" onClick={() => enterCreated(created)}>{room.enter}<ArrowRight size={16} /></button>
      </>}>
        <p className="muted">{keyEnabled ? room.shareKey : room.shareCode}</p>
        <div className="created-room-code">
          <span>{common.code}</span><strong>{created.id}</strong>
          <button className="button button--secondary" type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(created.id); setCopied(true); }
            catch { notify(room.copyFailed, 'error'); }
          }}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? common.copyDone : room.copyCode}</button>
        </div>
        <p className="muted">{redirectAt ? room.countdown(redirectRemaining) : room.readyHint}</p>
      </Modal>)}
  </main>;
}
