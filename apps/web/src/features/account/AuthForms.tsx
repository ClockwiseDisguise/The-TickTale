import { errorText, getCopy, useCopy, type Copy } from '../../shared/i18n';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, LoaderCircle, RefreshCw } from 'lucide-react';
import type { AdmissionPluginDescriptorDto, CaptchaChallenge } from '@ticktale/protocol';
import { Field } from '../../shared/ui/Field';
import { LocalSettingsButton } from '../../shared/ui/LanguageSettings';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { takeAuthNotice } from '../../shared/authNotice';
import { HttpFailure } from '../../shared/network';
import type { UserProfile } from '../../shared/types';
import { getCapabilities, getCaptcha, remoteLogin, remoteRegister } from './remoteTransport';

function useAuthOptions(notify: Notify) {
  const [plugins, setPlugins] = useState<AdmissionPluginDescriptorDto[] | null>(null);
  const [captchaEnabled, setCaptchaEnabled] = useState<boolean | null>(null);
  const [configError, setConfigError] = useState(false);
  async function loadConfig() {
    setConfigError(false);
    try {
      const config = await getCapabilities();
      setPlugins(config.admissionPlugins);
      setCaptchaEnabled(config.captchaEnabled ?? true);
    } catch {
      setConfigError(true);
      // 准入配置暂时不可用时，登录仍可通过验证码接口确认当前要求。
      setCaptchaEnabled(true);
    }
  }
  useEffect(() => { const message = takeAuthNotice(); if (message) notify(message, 'info'); }, [notify]);
  useEffect(() => { void loadConfig(); }, []);
  return { configError, loadConfig, plugins, captchaEnabled, setCaptchaEnabled };
}

type AuthError = Error | Exclude<keyof Copy['auth'], 'enterField'>;

export function AuthForm({ registration, invitationParams = null, onLogin, onNavigate, onBackToInvite, onAbout, notify }: {
  registration: boolean; onLogin: (profile: UserProfile) => void;
  /** 注册深链上的查询参数；由各插件 descriptor 的 linkParam 认领，参数名不写死。 */
  invitationParams?: Record<string, string> | null;
  onBackToInvite?(): void;
  onAbout?(): void;
  onNavigate: (page: 'login' | 'register') => void; notify: Notify;
}) {
  const copy = useCopy();
  const { auth, common, admission } = copy;
  const describe = (failure: AuthError) => typeof failure === 'string' ? auth[failure] : errorText(failure, copy);
  const [captchaText, setCaptchaText] = useState('');
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [selectedPluginId, setSelectedPluginId] = useState('');
  const [createdUsername, setCreatedUsername] = useState('');
  const created = !!createdUsername;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError>();
  const [challenge, setChallenge] = useState<CaptchaChallenge | null>(null);
  const [captchaError, setCaptchaError] = useState<AuthError>();
  const { configError, loadConfig, plugins, captchaEnabled, setCaptchaEnabled } = useAuthOptions(notify);
  async function refreshCaptcha(announceFailure = false) {
    if (!captchaEnabled) return;
    try {
      const next = await getCaptcha();
      if (!next) setCaptchaEnabled(false);
      setCaptchaError(undefined);
      setChallenge(next);
      setCaptchaText('');
    } catch (failure) {
      const message = failure instanceof Error ? failure : 'captchaError';
      if (announceFailure) notify(describe(message), 'error');
      else if (challenge) setError(message);
      else setCaptchaError(message);
    }
  }
  useEffect(() => { setError(undefined); setPasswordMismatch(false); if (registration) setCreatedUsername(''); }, [registration]);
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
    setError(undefined);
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
    setError(undefined);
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
    if (!username) return setError('usernameRequired');
    if (registration && !displayName) return setError('nameRequired');
    if (registration && !email) return setError('emailRequired');
    if (!password) return setError('passwordRequired');
    if (registration) {
      const length = [...password].length;
      if (length < 8 || length > 128) return setError('passwordLength');
      const mismatch = password !== data.get('confirmation');
      setPasswordMismatch(mismatch);
      if (mismatch) return;
    }
    setBusy(true); setError(undefined);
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
        notify(getCopy().auth.created, 'success');
        onNavigate('login');
      } else onLogin(profile);
    } catch (failure) {
      if (!captchaEnabled && failure instanceof HttpFailure && failure.code === 'captcha-invalid') {
        setCaptchaEnabled(true);
        setError('captchaEnabled');
        return;
      }
      const message = failure instanceof Error ? failure : 'connectionFailed';
      if (failure instanceof HttpFailure && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429) setError(message);
      else notify(describe(message), 'error');
      void refreshCaptcha();
    } finally { setBusy(false); }
  }
  return <>
  <section className={'auth-scene' + (registration ? ' auth-scene--register' : '')} data-failed={!!error} data-created={created}>
    <div className="auth-form-wrap">
      <div className="auth-form-body" key={registration ? 'register' : 'login'}>
        {registration && <button className="back-link" type="button" disabled={busy} onClick={() => onNavigate('login')}><ArrowLeft size={16} />{auth.backLogin}</button>}
        {!registration && onBackToInvite && <button className="back-link" type="button" disabled={busy} onClick={onBackToInvite}><ArrowLeft size={16} />{auth.backInvite}</button>}
        {registration
          ? <h1 className="auth-title">{auth.registerLead}<br /><span>{auth.registerEnd}</span></h1>
          : <h1 className="auth-title auth-title--login" id="auth-form-title">{auth.welcome}</h1>}
        {registration && <h2 className="sr-only" id="auth-form-title">{auth.register}</h2>}
        {registration && (configError
          ? <p className="inline-error" role="alert">{auth.unavailable} <button type="button" className="text-button" onClick={() => void loadConfig()}>{common.retry}</button></p>
          : plugins === null
            ? <p className="auth-privacy" role="status">{auth.loading}</p>
            : plugins.length === 0 && <p className="auth-privacy">{auth.closed}</p>)}
        <form onSubmit={submit} onChange={change} className="form-grid auth-form" aria-labelledby="auth-form-title"
          aria-busy={captchaEnabled === null} noValidate>
          <div className="auth-form-pair">
            <Field label={auth.username} hint={registration ? auth.usernameHint : undefined}><input name="username" autoFocus={!registration && !created && !onBackToInvite && allowPageAutoFocus()} autoComplete="username" defaultValue={registration ? '' : createdUsername} placeholder={auth.usernamePlaceholder} maxLength={32} /></Field>
            {registration && <Field label={common.nickname}><input name="displayName" autoComplete="nickname" placeholder={common.namePlaceholder} maxLength={24} /></Field>}
          </div>
          {registration && <Field label={auth.email} hint={auth.emailHint}><input name="email" type="email" autoComplete="email" placeholder={auth.emailPlaceholder} maxLength={254} /></Field>}
          <div className="auth-form-pair">
            <Field label={auth.password} hint={registration ? auth.passwordHint : undefined}><PasswordInput name="password" autoComplete={registration ? 'new-password' : 'current-password'} placeholder={registration ? auth.setPassword : auth.passwordPlaceholder} /></Field>
            {registration && <Field label={auth.confirmPassword} error={passwordMismatch ? auth.mismatch : undefined}><PasswordInput name="confirmation" autoComplete="new-password" placeholder={auth.repeatPassword} /></Field>}
          </div>
          {registration && plugins !== null && plugins.length > 1 && <div className="auth-admission-tabs" role="radiogroup" aria-label={auth.method}>
            {plugins.map(plugin => <button key={plugin.id} type="button" role="radio" aria-checked={selected?.id === plugin.id} className={'button button--ghost' + (selected?.id === plugin.id ? ' is-active' : '')} onClick={() => selectPlugin(plugin)}>{admission[plugin.id]?.title ?? plugin.title}</button>)}
          </div>}
          {registration && selected?.fields.map(field => {
            const { label, hint } = admission[selected.id]?.fields?.[field.name] ?? field;
            return <Field key={field.name} label={label} hint={hint}>
              <input aria-label={label} name={field.name} autoComplete="off" inputMode={field.inputMode} maxLength={field.maxLength} value={filled[field.name] ?? ''} placeholder={auth.enterField(label)} onChange={event => changeCredential(field.name, event.target.value)} />
            </Field>;
          })}
          {captchaEnabled && <div className="auth-captcha">
            {captchaError && !challenge ? <div className="field auth-captcha__error">
              <span className="field__label">{auth.captcha}</span>
              <p role="alert" className="inline-error">{describe(captchaError)}</p>
            </div> : <>
              <Field label={auth.captcha}><input name="captcha" placeholder={auth.captchaPlaceholder} value={captchaText} autoComplete="off" maxLength={16} onChange={event => setCaptchaText(event.target.value)} /></Field>
              <div className="captcha-image">{challenge && <img src={challenge.image} alt={auth.captchaImage} />}</div>
            </>}
            <button type="button" className="refresh-button" aria-label={auth.captchaRefresh} title={auth.captchaRefresh} disabled={busy} onClick={() => void refreshCaptcha(!!challenge)}><RefreshCw size={18} /></button>
          </div>}
          {error && <p className="inline-error" role="alert">{describe(error)}</p>}
          {!registration && captchaEnabled === null
            ? <LoadingDots className="loading-state--inline" label={auth.loadingLogin} delayMs={350} />
            : <button type="submit" className="button button--primary button--wide auth-submit" disabled={!ready || busy}>{busy ? <LoaderCircle size={18} className="spin" /> : null}{busy ? auth.connecting : registration ? auth.create : auth.submit}{!busy && <ArrowRight size={18} />}</button>}
        </form>
        {!registration && !onBackToInvite && <p className="auth-switch">
          {(configError || (plugins?.length ?? 0) > 0) && <>
            <span>{auth.noAccount}</span><button type="button" className="text-button" disabled={busy} onClick={() => onNavigate('register')}>{auth.signUp}</button>
            <span aria-hidden="true"> · </span>
          </>}
          {onAbout && <><button type="button" className="text-button" onClick={onAbout}>{common.about}</button><span aria-hidden="true"> · </span></>}
          <LocalSettingsButton />
        </p>}
      </div>
    </div>
  </section>
  </>;
}
