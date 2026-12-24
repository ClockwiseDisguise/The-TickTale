import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { ArrowRight } from 'lucide-react';
import { remoteGuestProfile } from '../../shared/sessionApi';
import type { UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { validateDisplayName } from './validation';

export function GuestNameField({ value, onChange, inputRef }: { value: string; onChange(value: string): void; inputRef?: RefObject<HTMLInputElement | null> }) {
  return <Field label="昵称" hint="游客对局不计入正式战绩。管理员可查看房间操作和对局复盘，包括角色、游戏事件和公开聊天。记录保留 90 天。" error={value ? validateDisplayName(value) : undefined}>
    <input ref={inputRef} name="displayName" autoComplete="nickname" placeholder="希望大家如何称呼你" maxLength={24}
      autoFocus={allowPageAutoFocus()} value={value} onChange={event => onChange(event.target.value)} />
  </Field>;
}

export function GuestEntry({ onClose, onLogin }: { onClose(): void; onLogin(profile: UserProfile): void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (allowPageAutoFocus()) nameRef.current?.focus(); }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || validateDisplayName(name)) return;
    setBusy(true);
    try { onLogin(await remoteGuestProfile(name)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '暂时无法联机，请稍后重试'); }
    finally { setBusy(false); }
  }
  return <Modal title="游客联机" onClose={onClose} dismissible={!busy}>
    <form className="form-grid guest-form" onSubmit={submit}>
      <GuestNameField inputRef={nameRef} value={name} onChange={value => { setName(value); setError(''); }} />
      {error && <p role="alert" className="inline-error">{error}</p>}
      <button className="button button--primary guest-form__submit" disabled={busy || !!validateDisplayName(name)}>
        {busy ? '正在连接…' : '以游客身份进入'}<ArrowRight size={18} />
      </button>
    </form>
  </Modal>;
}
