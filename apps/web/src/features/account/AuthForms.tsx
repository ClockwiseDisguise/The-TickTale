import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpenText, LoaderCircle, RefreshCw, VenetianMask } from 'lucide-react';
import type { AdmissionPluginDescriptorDto, CaptchaChallenge } from '@ticktale/protocol';
import { Field } from '../../shared/ui/Field';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { takeAuthNotice } from '../../shared/authNotice';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { ClockHeading } from '../lobby/ClockHeading';
import { GuestEntry } from './GuestEntry';
import { getCapabilities, getCaptcha, remoteLogin, remoteRegister } from './remoteTransport';

function useAuthOptions(notify: Notify) {
  const [plugins, setPlugins] = useState<AdmissionPluginDescriptorDto[] | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState<boolean | null>(null);
  const [configError, setConfigError] = useState('');
  async function loadConfig() {
    setConfigError('');
    try {
      const config = await getCapabilities();
      setPlugins(config.admissionPlugins);
      setCaptchaEnabled(config.captchaEnabled ?? true);
    } catch {
      setConfigError('暂时无法注册。');
      // 准入配置暂时不可用时，登录仍可通过验证码接口确认当前要求。
      setCaptchaEnabled(true);
    }
  }
  useEffect(() => { const message = takeAuthNotice(); if (message) notify(message, 'info'); }, [notify]);
  useEffect(() => { void loadConfig(); }, []);
  return { configError, loadConfig, plugins, captchaEnabled, setCaptchaEnabled };
}

export function AuthForm({ registration, invitationParams = null, onLogin, onNavigate, onBackToInvite, onAbout, notify }: {
  registration: boolean; onLogin: (profile: UserProfile) => void;
  /** 注册深链上的查询参数；由各插件 descriptor 的 linkParam 认领，参数名不写死。 */
  invitationParams?: Record<string, string> | null;
  onBackToInvite?(): void;
  onAbout?(): void;
  onNavigate: (page: 'login' | 'register') => void; notify: Notify;
}) {
  const [captchaText, setCaptchaText] = useState('');
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [selectedPluginId, setSelectedPluginId] = useState('');
  const [createdUsername, setCreatedUsername] = useState('');
  const created = !!createdUsername;
  const [guest, setGuest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<CaptchaChallenge | null>(null);
  const { configError, loadConfig, plugins, captchaEnabled, setCaptchaEnabled } = useAuthOptions(notify);
  async function refreshCaptcha(announceFailure = false) {
    if (!captchaEnabled) return;
    try {
      const next = await getCaptcha();
      if (!next) setCaptchaEnabled(false);
      setChallenge(next);
      setCaptchaText('');
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : '验证码加载失败，请重试';
      if (announceFailure) notify(message, 'error'); else setError(message);
    }
  }
  useEffect(() => { setError(''); setGuest(false); setPasswordMismatch(false); if (registration) setCreatedUsername(''); }, [registration]);
  useEffect(() => { void refreshCaptcha(); }, [captchaEnabled]);
  const params: Record<string, string> = invitationParams ?? {};
  // 多个插件声明同名参数时，取 descriptor 顺序里的第一个。
  const linkedPlugin = plugins?.find(plugin => plugin.linkParam !== undefined && params[plugin.linkParam.param] !== undefined) ?? null;
  const linkedField = linkedPlugin?.linkParam?.field;
  const linkedValue = linkedPlugin?.linkParam === undefined ? undefined : params[linkedPlugin.linkParam.param];
  const selected = plugins?.find(plugin => plugin.id === selectedPluginId) ?? linkedPlugin ?? plugins?.[0] ?? null;
  // 链接预填在渲染期派生：等 config 到达后再写 state 会让输入框先空一帧。
  const filled = selected !== null && selected.id === linkedPlugin?.id && linkedField !== undefined && linkedValue !== undefined && credentials[linkedField] === undefined
    ? { ...credentials, [linkedField]: linkedValue }
    : credentials;
  const admissionReady = selected !== null
    && selected.fields.every(field => !field.required || (filled[field.name] ?? '').trim().length > 0);
  // 密码管理器可能直接填入账号资料而不触发 change。让浏览器保留这些值，提交时再读表单校验。
  const ready = (captchaEnabled === false || (!!challenge && !!captchaText.trim())) && (!registration || admissionReady);
  function change(event: FormEvent<HTMLFormElement>) {
    setError('');
    if (registration) {
      const data = new FormData(event.currentTarget);
      setPasswordMismatch(!!data.get('confirmation') && data.get('password') !== data.get('confirmation'));
    }
  }
  const changeCredential = (field: string, value: string) => setCredentials(current => ({ ...current, [field]: value }));
  function selectPlugin(plugin: AdmissionPluginDescriptorDto) {
    if (plugin.id === selected?.id) return;
    setSelectedPluginId(plugin.id);
    // 只保留新插件仍然声明的同名字段，链接预填的邀请码不会因为切换方式而丢失。
    setCredentials(current => {
      const kept: Record<string, string> = {};
      for (const field of plugin.fields) {
        const value = current[field.name];
        if (value !== undefined) kept[field.name] = value;
      }
      return kept;
    });
    setError('');
  }
  function submittedCredentials(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const field of selected?.fields ?? []) {
      const value = filled[field.name]?.trim();
      if (value) result[field.name] = value;
    }
    return result;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const data = new FormData(event.currentTarget);
    const username = String(data.get('username') ?? '').trim();
    const password = String(data.get('password') ?? '');
    const email = String(data.get('email') ?? '').trim();
    const displayName = String(data.get('displayName') ?? '').trim();
    if (!username) return setError('请输入用户名。');
    if (registration && !displayName) return setError('请输入昵称。');
    if (registration && !email) return setError('请输入邮箱。');
    if (!password) return setError('请输入密码。');
    if (registration) {
      const length = [...password].length;
      if (length < 8 || length > 128) return setError('密码须为 8–128 位字符。');
      const mismatch = password !== data.get('confirmation');
      setPasswordMismatch(mismatch);
      if (mismatch) return;
    }
    setBusy(true); setError('');
    try {
      const captcha = captchaEnabled && challenge ? { captchaId: challenge.id, captcha: captchaText } : undefined;
      const profile = registration
        ? await remoteRegister({
          username, email, displayName, password,
          admission: { pluginId: selected!.id, credentials: submittedCredentials() },
          ...captcha,
        })
        : await remoteLogin(username, password, captcha?.captchaId, captcha?.captcha);
      if (registration) {
        setCreatedUsername(username);
        setChallenge(null);
        setCaptchaText('');
        setCredentials({});
        void refreshCaptcha();
        notify('账号已创建，请登录。', 'success');
        onNavigate('login');
      } else onLogin(profile);
    } catch (failure) {
      if (!captchaEnabled && failure instanceof HttpFailure && failure.code === 'captcha-invalid') {
        setCaptchaEnabled(true);
        setError('管理员已开启图形验证码，请填写后重试。');
        return;
      }
      const message = failure instanceof Error ? failure.message : '无法连接服务器，请稍后重试';
      if (failure instanceof HttpFailure && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429) setError(message);
      else notify(message, 'error');
      void refreshCaptcha();
    } finally { setBusy(false); }
  }
  return <>
  <section className={'auth-scene' + (registration ? ' auth-scene--register' : '')} data-failed={!!error} data-created={created}>
    <div className="auth-form-wrap">
      <div className="auth-form-body" key={registration ? 'register' : 'login'}>
        {registration && <button className="back-link" type="button" disabled={busy} onClick={() => onNavigate('login')}><ArrowLeft size={16} />返回登录</button>}
        {!registration && onBackToInvite && <button className="back-link" type="button" disabled={busy} onClick={onBackToInvite}><ArrowLeft size={16} />返回房间邀请</button>}
        {registration
          ? <h1 className="auth-title">写下你的名字，<br /><span>今夜，为你留座。</span></h1>
          : <ClockHeading className="auth-title" />}
        <h2 className="sr-only" id="auth-form-title">{registration ? '注册账号' : '欢迎回到钟楼'}</h2>
        {!registration && !onBackToInvite && <nav className="auth-tabs" aria-label="游客联机与线下说书">
          <button type="button" className="auth-tab" disabled={busy} onClick={() => { setError(''); setGuest(true); }}>
            <VenetianMask size={19} aria-hidden="true" /><strong>游客联机</strong>
          </button>
          <a className="auth-tab" href="/storyteller/">
            <BookOpenText size={19} aria-hidden="true" /><strong>线下说书</strong>
          </a>
        </nav>}
        {registration && (configError
          ? <p className="inline-error" role="alert">{configError} <button type="button" className="text-button" onClick={() => void loadConfig()}>重试</button></p>
          : plugins === null
            ? <p className="auth-privacy" role="status">正在加载注册配置…</p>
            : plugins.length === 0 && <p className="auth-privacy">注册暂未开放，请联系管理员。</p>)}
        <form onSubmit={submit} onChange={change} className="form-grid auth-form" aria-labelledby="auth-form-title" noValidate>
          <div className="auth-form-pair">
            <Field label="用户名" hint={registration ? '注册后不可修改' : undefined}><input name="username" autoFocus={!registration && !created && !onBackToInvite && allowPageAutoFocus()} autoComplete="username" defaultValue={registration ? '' : createdUsername} placeholder="输入用户名" maxLength={32} /></Field>
            {registration && <Field label="昵称"><input name="displayName" autoComplete="nickname" placeholder="希望大家如何称呼你" maxLength={24} /></Field>}
          </div>
          {registration && <Field label="邮箱" hint="支持 QQ、163、Outlook 等常见邮箱"><input name="email" type="email" autoComplete="email" placeholder="输入常用邮箱" maxLength={254} /></Field>}
          <div className="auth-form-pair">
            <Field label="密码" hint={registration ? '8–128 位字符' : undefined}><PasswordInput name="password" autoComplete={registration ? 'new-password' : 'current-password'} placeholder={registration ? '设置登录密码' : '输入密码'} /></Field>
            {registration && <Field label="确认密码" error={passwordMismatch ? '两次输入的密码不一致' : undefined}><PasswordInput name="confirmation" autoComplete="new-password" placeholder="再次输入密码" /></Field>}
          </div>
          {registration && plugins !== null && plugins.length > 1 && <div className="auth-admission-tabs" role="radiogroup" aria-label="注册方式">
            {plugins.map(plugin => <button key={plugin.id} type="button" role="radio" aria-checked={selected?.id === plugin.id} className={'button button--ghost' + (selected?.id === plugin.id ? ' is-active' : '')} onClick={() => selectPlugin(plugin)}>{plugin.title}</button>)}
          </div>}
          {registration && selected?.fields.map(field => <Field key={field.name} label={field.label} hint={field.hint}>
            <input aria-label={field.label} name={field.name} autoComplete="off" inputMode={field.inputMode} maxLength={field.maxLength} value={filled[field.name] ?? ''} placeholder={`输入${field.label}`} onChange={event => changeCredential(field.name, event.target.value)} />
          </Field>)}
          {captchaEnabled && <div className="auth-captcha">
            <Field label="验证码"><input name="captcha" placeholder="输入验证码" value={captchaText} autoComplete="off" maxLength={16} onChange={event => setCaptchaText(event.target.value)} /></Field>
            <div className="captcha-image">{challenge && <img src={challenge.image} alt="登录验证码" />}</div>
            <button type="button" className="refresh-button" aria-label="刷新验证码" title="刷新验证码" disabled={busy} onClick={() => void refreshCaptcha(!!challenge)}><RefreshCw size={18} /></button>
          </div>}
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button type="submit" className="button button--primary button--wide auth-submit" disabled={!ready || busy}>{busy ? <LoaderCircle size={18} className="spin" /> : null}{busy ? '正在连接…' : registration ? '创建账号' : '登录钟楼'}{!busy && <ArrowRight size={18} />}</button>
        </form>
        {!registration && !onBackToInvite && <p className="auth-switch">
          {(configError !== '' || (plugins?.length ?? 0) > 0) && <>
            <span>没有账号？</span><button type="button" className="text-button" disabled={busy} onClick={() => onNavigate('register')}>立即注册</button>
            {onAbout && <span aria-hidden="true"> · </span>}
          </>}
          {onAbout && <button type="button" className="text-button" onClick={onAbout}>关于本站</button>}
        </p>}
      </div>
    </div>
  </section>
  {guest && !registration && !onBackToInvite && <GuestEntry onClose={() => setGuest(false)} onLogin={onLogin} />}
  </>;
}
