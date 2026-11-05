import { useEffect, useState } from 'react';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react';
import { Field } from '../../shared/ui';
import { takeAuthNotice } from '../../shared/authNotice';
import type { UserProfile } from '../../shared/types';
import type { DemoTransport, PendingVerification } from './demoTransport';
import { REMOTE_DEMO_ACCOUNTS, REMOTE_DEMO_PASSWORD, remoteLogin, remoteRegister } from './remoteTransport';

export type AccountPage = 'login' | 'register' | 'verify' | 'lobby' | 'identity' | 'create' | 'join' | 'profile';
export type Notify = (message: string, tone?: 'success' | 'error' | 'info') => void;
export function useCountdown(until: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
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
      <a className="auth-brand" href="#login"><img src="/icon.webp" width="44" height="44" alt="" /><span>The TickTale</span></a>
      <img className="auth-tower" src="/art/clocktower-poster.webp" alt="暮色中洒满暖光的钟楼与拱廊" />
      <div className="auth-story"><h1>钟声响起，<br />故事从你开始。</h1><p>善意藏于谎言，真相隐于夜色。<br />在这座小镇，每一个声音都至关重要。</p><div className="auth-story__rule"><span />一场关于信任的游戏<span /></div></div>
      <span className="auth-edition">THE TICKTALE · 血染钟楼在线演绎</span>
    </aside>
    <section className="auth-content">{children}</section>
  </main>;
}

export function AuthForm({ registration, onLogin, onNavigate, onExperience, notify }: {
  registration: boolean; service: DemoTransport; onLogin: (profile: UserProfile) => void; onPending: (pending: PendingVerification) => void;
  onNavigate: (page: AccountPage) => void; onExperience: () => void; notify: Notify;
}) {
  const [values, setValues] = useState({ username: '', email: '', displayName: '', password: '', confirmation: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(takeAuthNotice);
  const valid = !!values.username.trim() && !!values.password && (!registration || (!!values.email.trim() && !!values.displayName.trim() && [...values.password].length >= 15 && values.password === values.confirmation));
  const change = (field: keyof typeof values, value: string) => { setValues(current => ({ ...current, [field]: value })); setError(''); };
  async function authenticate(username: string, password: string, registering = false) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const profile = registering ? await remoteRegister({ username: username.trim(), email: values.email.trim(), displayName: values.displayName.trim(), password }) : await remoteLogin(username, password);
      onLogin(profile);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : '无法连接服务器，请稍后重试';
      setError(message); notify(message, 'error');
    } finally { setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); if (valid) void authenticate(values.username, values.password, registration); }
  return <AuthFrame registration={registration}><div className="auth-form-wrap">
    {registration && <button className="back-link" type="button" onClick={() => onNavigate('login')}><ArrowLeft size={16} />返回登录</button>}
    <h2 className="auth-title">{registration ? '写下你的名字' : '欢迎回到钟楼'}</h2>
    <p className="auth-subtitle">{registration ? '每一段传说，都需要一个新的名字。' : '入座之前，先让小镇记住你。'}</p>
    <div className="auth-mode"><ShieldCheck size={15} /><span>联机演示 · 账号与对局保存在本次服务中</span></div>
    <form onSubmit={submit} className="form-grid auth-form" noValidate>
      {registration ? <div className="auth-form-pair">
        <Field label="用户名" hint="注册后不可修改"><input name="username" autoComplete="username" value={values.username} placeholder="输入用户名" maxLength={32} onChange={event => change('username', event.target.value)} /></Field>
        <Field label="邮箱" hint="支持 QQ、163、Outlook 等常见邮箱"><input name="email" type="email" autoComplete="email" value={values.email} placeholder="输入常用邮箱" maxLength={254} onChange={event => change('email', event.target.value)} /></Field>
      </div> : <Field label="用户名"><input name="username" autoComplete="username" value={values.username} placeholder="输入用户名" maxLength={32} onChange={event => change('username', event.target.value)} /></Field>}
      {registration && <Field label="昵称"><input name="displayName" autoComplete="nickname" value={values.displayName} placeholder="希望大家如何称呼你" maxLength={24} onChange={event => change('displayName', event.target.value)} /></Field>}
      <Field label="密码" hint={registration ? '15–128 位字符' : undefined}><PasswordInput name="password" autoComplete={registration ? 'new-password' : 'current-password'} value={values.password} placeholder={registration ? '设置登录密码' : '输入密码'} onChange={event => change('password', event.target.value)} /></Field>
      {registration && <Field label="确认密码" error={values.confirmation && values.password !== values.confirmation ? '两次输入的密码不一致' : undefined}><PasswordInput name="confirmation" autoComplete="new-password" value={values.confirmation} placeholder="再次输入密码" onChange={event => change('confirmation', event.target.value)} /></Field>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button type="submit" className="button button--primary button--wide auth-submit" disabled={!valid || busy}>{busy ? <LoaderCircle size={18} className="spin" /> : null}{busy ? '正在连接…' : registration ? '创建账号' : '登录钟楼'}{!busy && <ArrowRight size={18} />}</button>
    </form>
    <p className="auth-switch">{registration ? '已有账号？' : '没有账号？'}<button type="button" className="text-button" onClick={() => onNavigate(registration ? 'login' : 'register')}>{registration ? '立即登录' : '立即注册'}</button></p>
    {!registration && <><div className="auth-or"><span />或者，从故事开始<span /></div><button className="button button--secondary button--wide experience-button" disabled={busy} type="button" onClick={onExperience}>体验对局<ArrowRight size={17} /></button><p className="auth-experience-note">以旅人账号进入大厅，邀请五位玩家共同入座</p><details className="demo-credentials" open><summary>使用演示账号登录</summary><p>六个账号共用密码 {REMOTE_DEMO_PASSWORD}。请为每位参与者选择不同账号。同一账号在另一浏览器登录会使旧页面退出；同一浏览器的多个标签页保持登录。</p><div className="button-row">{REMOTE_DEMO_ACCOUNTS.map(account => <button key={account.username} className="button button--ghost button--small" type="button" disabled={busy} onClick={() => void authenticate(account.username, REMOTE_DEMO_PASSWORD)}>{account.label}</button>)}</div></details></>}
    <p className="auth-privacy">邮箱验证与验证码暂未启用。服务重启会清空本次演示数据。</p>
  </div></AuthFrame>;
}

export function VerificationPage({ onNavigate }: { pending: PendingVerification | null; service: DemoTransport; onPending: (pending: PendingVerification) => void; onNavigate: (page: AccountPage) => void; notify: Notify }) {
  return <AuthFrame><div className="auth-form-wrap"><h2 className="auth-title">直接进入故事</h2><p>本次联机演示无需邮箱验证。</p><button type="button" className="button button--primary" onClick={() => onNavigate('login')}>返回登录<ArrowRight size={16} /></button></div></AuthFrame>;
}
