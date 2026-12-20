import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { remoteGuestProfile } from '../../shared/sessionApi';
import type { UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { validateDisplayName } from './validation';

export function GuestNameField({ value, onChange }: { value: string; onChange(value: string): void }) {
  return <Field label="昵称" error={value ? validateDisplayName(value) : undefined}>
    <input name="displayName" autoComplete="nickname" placeholder="希望大家如何称呼你" maxLength={24}
      autoFocus={allowPageAutoFocus()} value={value} onChange={event => onChange(event.target.value)} />
  </Field>;
}

export function GuestEntry({ onBack, onLogin }: { onBack(): void; onLogin(profile: UserProfile): void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || validateDisplayName(name)) return;
    setBusy(true);
    try { onLogin(await remoteGuestProfile(name)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '暂时无法联机，请稍后重试'); }
    finally { setBusy(false); }
  }
  return <section className="auth-scene"><div className="auth-form-wrap"><div className="auth-form-body">
    <button type="button" className="back-link" disabled={busy} onClick={onBack}><ArrowLeft size={16} />返回菜单</button>
    <h1 className="auth-title">游客联机</h1>
    <form className="form-grid auth-form" onSubmit={submit}>
      <GuestNameField value={name} onChange={value => { setName(value); setError(''); }} />
      {error && <p role="alert" className="inline-error">{error}</p>}
      <button className="button button--primary button--wide auth-submit" disabled={busy || !!validateDisplayName(name)}>
        {busy ? '正在连接…' : '以游客身份进入'}<ArrowRight size={18} />
      </button>
      <p className="auth-privacy">游客对局不计入正式战绩。</p>
    </form>
  </div></div></section>;
}
