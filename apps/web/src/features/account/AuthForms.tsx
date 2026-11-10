import { useEffect, useState } from 'react';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { registrationInvitationTokenSchema, type RegistrationMode } from '@ticktale/protocol';
import { Field } from '../../shared/ui';
import { takeAuthNotice } from '../../shared/authNotice';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { getCapabilities, getCaptcha, inspectRegistrationInvitation, remoteLogin, remoteRegister, type Captcha } from './remoteTransport';

export type AccountPage = 'login' | 'register' | 'lobby' | 'identity' | 'create' | 'join' | 'profile' | 'friends' | 'admin';
export type Notify = (message: string, tone?: 'success' | 'error' | 'info') => void;
export function useCountdown(until: number): number {
  const [, refresh] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const remainingMs = until - Date.now();
      if (remainingMs <= 0) return;
      timer = setTimeout(() => { refresh(value => value + 1); schedule(); }, remainingMs % 1000 || 1000);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [until]);
  // A new server deadline must use this render's clock, not the previous tick.
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  return <span className="password-input"><input {...props} type={visible ? 'text' : 'password'} />
    <button type="button" className="icon-button" aria-label={visible ? '隐藏密码' : '显示密码'} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
  </span>;
}
function AuthFrame({ children, registration = false }: { children: ReactNode; registration?: boolean }) {
  return <main className={'auth-scene' + (registration ? ' auth-scene--register' : '')}>
    <aside className="auth-illustration" aria-label="血染钟楼的故事">
      <a className="auth-brand" href="#login"><img src="/compact/icon.webp" width="44" height="44" alt="" /><span>The TickTale</span></a>
      <img className="auth-tower" src="/art/clocktower-poster.webp" alt="暮色中洒满暖光的钟楼与拱廊" />
      <div className="auth-story"><h1>钟声响起，<br />故事从你开始。</h1><p>善意藏于谎言，真相隐于夜色。<br />在这座小镇，每一个声音都至关重要。</p><div className="auth-story__rule"><span />一场关于信任的游戏<span /></div></div>
      <span className="auth-edition">THE TICKTALE · 血染钟楼在线演绎</span>
    </aside>
    <section className="auth-content">{children}</section>
  </main>;
}

type InvitationState = { status: 'loading' | 'invalid' | 'error' } | { status: 'valid'; expiresAt: number };
const invalidInvitationMessage = '邀请链接无效、已使用、已撤销或已过期。请联系管理员获取新的邀请。';
const invitationUnavailable = (error: unknown) => error instanceof HttpFailure && ['registration-invitation-invalid', 'registration-invitation-not-found'].includes(error.code ?? '');

export function AuthForm({ registration, invitationToken = null, invitationCode = null, onLogin, onNavigate, notify }: {
  registration: boolean; onLogin: (profile: UserProfile) => void;
  invitationToken?: string | null;
  invitationCode?: string | null;
  onNavigate: (page: AccountPage) => void; notify: Notify;
}) {
  const [values, setValues] = useState({ username: '', email: '', displayName: '', password: '', confirmation: '', invitationCode: invitationCode ?? '', captcha: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(takeAuthNotice);
  const [challenge, setChallenge] = useState<Captcha | null>(null);
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>('disabled');
  const [invitation, setInvitation] = useState<InvitationState>({ status: 'loading' });
  const [inspectionAttempt, setInspectionAttempt] = useState(0);
  const invited = registration && invitationToken !== null;
  async function refreshCaptcha() { try { setChallenge(await getCaptcha()); setValues(v => ({ ...v, captcha: '' })); } catch (error) { setError(error instanceof Error ? error.message : '验证码加载失败，请重试'); } }
  useEffect(() => { void refreshCaptcha(); void getCapabilities().then(config => setRegistrationMode(config.registrationMode)).catch(() => setRegistrationMode('disabled')); }, []);
  useEffect(() => {
    if (!invited) return;
    if (!registrationInvitationTokenSchema.safeParse(invitationToken).success) { setInvitation({ status: 'invalid' }); return; }
    let active = true;
    setInvitation({ status: 'loading' });
    void inspectRegistrationInvitation(invitationToken!).then(result => {
      if (active) setInvitation({ status: 'valid', expiresAt: result.expiresAt });
    }, failure => { if (active) setInvitation({ status: invitationUnavailable(failure) ? 'invalid' : 'error' }); });
    return () => { active = false; };
  }, [invited, invitationToken, inspectionAttempt]);
  const registrationOpen = registrationMode !== 'disabled';
  const invitationRequired = !invited && (registrationMode !== 'open' || invitationCode !== null);
  const registrationAllowed = invited ? invitation.status === 'valid' : registrationOpen || !!values.invitationCode.trim();
  const valid = !!challenge && !!values.captcha.trim() && (!registration || registrationAllowed) && !!values.username.trim() && !!values.password && (!registration || (!!values.email.trim() && !!values.displayName.trim() && [...values.password].length >= 8 && values.password === values.confirmation && (!invitationRequired || !!values.invitationCode.trim())));
  const change = (field: keyof typeof values, value: string) => { setValues(current => ({ ...current, [field]: value })); setError(''); };
  async function authenticate(username: string, password: string, registering = false) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const invitationCode = values.invitationCode.trim();
      const profile = registering
        ? await remoteRegister({ username: username.trim(), email: values.email.trim(), displayName: values.displayName.trim(), password, captchaId: challenge!.id, captcha: values.captcha, ...(invited ? { invitationToken: invitationToken! } : invitationCode ? { invitationCode } : {}) })
        : await remoteLogin(username, password, challenge!.id, values.captcha);
      if (registering) { notify('账号已创建，请使用新的验证码登录', 'success'); onNavigate('login'); } else onLogin(profile);
    } catch (failure) {
      if (invited && invitationUnavailable(failure)) { setInvitation({ status: 'invalid' }); return; }
      const message = failure instanceof Error ? failure.message : '无法连接服务器，请稍后重试';
      setError(message); notify(message, 'error'); void refreshCaptcha();
    } finally { setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); if (valid) void authenticate(values.username, values.password, registration); }
  return <AuthFrame registration={registration}><div className="auth-form-wrap">
    {registration && <button className="back-link" type="button" onClick={() => onNavigate('login')}><ArrowLeft size={16} />返回登录</button>}
    <h2 className="auth-title">{registration ? '写下你的名字' : '欢迎回到钟楼'}</h2>
    <p className="auth-subtitle">{registration ? '每一段传说，都需要一个新的名字。' : '入座之前，先让小镇记住你。'}</p>
    {!registrationOpen && !invited && invitationCode === null && <p className="auth-privacy">注册暂未开放，请联系管理员获取邀请链接。</p>}
    {invited && <div className="auth-invitation" aria-live="polite">
      {invitation.status === 'loading' && <p role="status"><LoaderCircle className="spin" size={18} />正在验证邀请链接…</p>}
      {invitation.status === 'valid' && <p className="text-success">邀请已验证，有效期至 <time dateTime={new Date(invitation.expiresAt).toISOString()}>{new Date(invitation.expiresAt).toLocaleString('zh-CN')}</time>。完成注册后，邀请即失效。</p>}
      {invitation.status === 'invalid' && <p className="inline-error" role="alert">{invalidInvitationMessage}</p>}
      {invitation.status === 'error' && <><p className="inline-error" role="alert">暂时无法验证邀请，请检查网络后重试。</p><button type="button" className="button button--secondary" onClick={() => setInspectionAttempt(value => value + 1)}>重新验证</button></>}
    </div>}
    {(!invited || invitation.status === 'valid') && <form onSubmit={submit} className="form-grid auth-form" noValidate>
      {registration ? <div className="auth-form-pair">
        <Field label="用户名" hint="注册后不可修改"><input name="username" autoComplete="username" value={values.username} placeholder="输入用户名" maxLength={32} onChange={event => change('username', event.target.value)} /></Field>
        <Field label="邮箱" hint="支持 QQ、163、Outlook 等常见邮箱"><input name="email" type="email" autoComplete="email" value={values.email} placeholder="输入常用邮箱" maxLength={254} onChange={event => change('email', event.target.value)} /></Field>
      </div> : <Field label="用户名"><input name="username" autoComplete="username" value={values.username} placeholder="输入用户名" maxLength={32} onChange={event => change('username', event.target.value)} /></Field>}
      {registration && <Field label="昵称"><input name="displayName" autoComplete="nickname" value={values.displayName} placeholder="希望大家如何称呼你" maxLength={24} onChange={event => change('displayName', event.target.value)} /></Field>}
      <Field label="密码" hint={registration ? '8–128 位字符' : undefined}><PasswordInput name="password" autoComplete={registration ? 'new-password' : 'current-password'} value={values.password} placeholder={registration ? '设置登录密码' : '输入密码'} onChange={event => change('password', event.target.value)} /></Field>
      {registration && <Field label="确认密码" error={values.confirmation && values.password !== values.confirmation ? '两次输入的密码不一致' : undefined}><PasswordInput name="confirmation" autoComplete="new-password" value={values.confirmation} placeholder="再次输入密码" onChange={event => change('confirmation', event.target.value)} /></Field>}
      {registration && invitationRequired && <Field label="邀请码" hint="本站仅限管理员邀请注册"><input aria-label="邀请码" name="invitationCode" autoComplete="off" value={values.invitationCode} placeholder="输入邀请码" maxLength={64} onChange={event => change('invitationCode', event.target.value)} /></Field>}
      <Field label="验证码"><input name="captcha" value={values.captcha} autoComplete="off" maxLength={16} onChange={event => change('captcha', event.target.value)} /></Field>
      <div className="button-row">{challenge && <img src={challenge.image} alt="登录验证码" />}<button type="button" className="button button--ghost" disabled={busy} onClick={() => void refreshCaptcha()}>刷新验证码</button></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button type="submit" className="button button--primary button--wide auth-submit" disabled={!valid || busy}>{busy ? <LoaderCircle size={18} className="spin" /> : null}{busy ? '正在连接…' : registration ? '创建账号' : '登录钟楼'}{!busy && <ArrowRight size={18} />}</button>
    </form>}
    {(registration || registrationOpen) && <p className="auth-switch">{registration ? '已有账号？' : '没有账号？'}<button type="button" className="text-button" onClick={() => onNavigate(registration ? 'login' : 'register')}>{registration ? '立即登录' : '立即注册'}</button></p>}
  </div></AuthFrame>;
}
