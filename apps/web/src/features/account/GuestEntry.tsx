import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { remoteGuestProfile } from '../../shared/sessionApi';
import type { UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { validateDisplayName } from './validation';

export function GuestNameField({ value, onChange }: { value: string; onChange(value: string): void }) {
  return <Field label="昵称" hint="仅用于本次游客身份" error={value ? validateDisplayName(value) : undefined}>
    <input name="displayName" autoComplete="nickname" placeholder="希望大家如何称呼你" maxLength={24}
      autoFocus value={value} onChange={event => onChange(event.target.value)} />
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
    <button type="button" className="back-link" disabled={busy} onClick={onBack}><ArrowLeft size={16} />返回登录</button>
    <h1 className="auth-title">游客联机</h1>
    <p className="auth-privacy">取个昵称，就能创建或加入真人房间。游客对局不计正式战绩。</p>
    <form className="form-grid auth-form" onSubmit={submit}>
      <GuestNameField value={name} onChange={value => { setName(value); setError(''); }} />
      {error && <p role="alert" className="inline-error">{error}</p>}
      <button className="button button--primary button--wide auth-submit" disabled={busy || !!validateDisplayName(name)}>
        {busy ? '正在连接…' : '以游客身份进入'}<ArrowRight size={18} />
      </button>
      <p className="auth-privacy">连续 24 小时未活动、清除 Cookie 或服务重启后，游客身份将失效，无法凭昵称找回。</p>
    </form>
  </div></div></section>;
}
