import { useEffect, useRef, useState } from 'react';
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, MailCheck, RefreshCw, ShieldCheck } from 'lucide-react';
import { Field } from '../../shared/ui';
import type { UserProfile } from '../../shared/types';
import type { DemoTransport, PendingVerification } from './demoTransport';
import { FlowError, unsupportedRemote } from './demoTransport';
import { lockDeadlineForIdentifier, maskEmail, validateCaptcha, validateConfirmation, validateDisplayName, validateEmail, validatePassword, validateUsername } from './validation';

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
  return <main className={`auth-scene${registration ? ' auth-scene--register' : ''}`}>
    <aside className="auth-illustration" aria-label="血染钟楼的故事">
      <a className="auth-brand" href="#login"><img src="/icon.webp" width="44" height="44" alt="" /><span>The TickTale</span></a>
      <img className="auth-tower" src="/login-background-tower.webp" alt="夜色中的哥特式钟楼" />
      <img className="auth-birds" src="/login-background-birds.webp" alt="" />
      <div className="auth-story"><span className="eyebrow">BLOOD ON THE CLOCKTOWER</span><h1>钟声响起，<br />故事从你开始。</h1><p>善意藏于谎言，真相隐于夜色。<br />在这座小镇，每一个声音都至关重要。</p><div className="auth-story__rule"><span />一场关于信任的游戏<span /></div></div>
      <span className="auth-edition">THE TICKTALE · 血染钟楼在线演绎</span>
    </aside>
    <section className="auth-content">{children}</section>
  </main>;
}

export function AuthForm({ registration, service, onLogin, onPending, onNavigate, onExperience, notify }: {
  registration: boolean; service: DemoTransport; onLogin: (profile: UserProfile) => void; onPending: (pending: PendingVerification) => void;
  onNavigate: (page: AccountPage) => void; onExperience: () => void; notify: Notify;
}) {
  const [values, setValues] = useState({ identifier: '', email: '', username: '', displayName: '', password: '', confirmation: '', captcha: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [challenge, setChallenge] = useState(() => service.getCaptcha());
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const [remote, setRemote] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [unverified, setUnverified] = useState(false);
  const [loginLock, setLoginLock] = useState<{ identifier: string; until: number } | null>(null);
  const locked = useCountdown(lockDeadlineForIdentifier(loginLock, values.identifier));
  const versions = useRef<Record<string, number>>({});
  const captchaRef = useRef<HTMLInputElement>(null);
  const validators: Record<string, (value: string) => string | undefined> = {
    identifier: value => value.trim() ? undefined : '请输入邮箱或用户名', email: validateEmail, username: validateUsername,
    displayName: validateDisplayName, password: registration ? validatePassword : value => value ? undefined : '请输入密码',
    confirmation: value => validateConfirmation(values.password, value), captcha: validateCaptcha,
  };
  const visibleFields = registration ? ['email', 'username', 'displayName', 'password', 'confirmation', 'captcha'] : ['identifier', 'password', 'captcha'];
  const valid = visibleFields.every(key => !validators[key]!(values[key as keyof typeof values])) && !errors.email && !errors.username;
  const change = (field: keyof typeof values, value: string) => {
    versions.current[field] = (versions.current[field] ?? 0) + 1;
    setValues(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
    setGlobalError('');
    if (field === 'identifier') setUnverified(false);
  };
  async function blur(field: keyof typeof values) {
    const error = validators[field]!(values[field]);
    setErrors(current => ({ ...current, [field]: error }));
    if (!error && registration && (field === 'email' || field === 'username')) {
      const version = versions.current[field] ?? 0;
      setChecking(current => ({ ...current, [field]: true }));
      await new Promise(resolve => setTimeout(resolve, 250));
      const available = await service.checkAvailability(field, values[field]);
      if (version === (versions.current[field] ?? 0)) setErrors(current => ({ ...current, [field]: available ? undefined : field === 'email' ? '该邮箱已被注册' : '该用户名已被使用' }));
      setChecking(current => ({ ...current, [field]: false }));
    }
  }
  function refreshCaptcha() { setChallenge(service.getCaptcha()); change('captcha', ''); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || locked) return;
    const nextErrors = Object.fromEntries(visibleFields.map(field => [field, validators[field]!(values[field as keyof typeof values])]));
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;
    setBusy(true); setGlobalError('');
    try {
      await new Promise(resolve => setTimeout(resolve, 280));
      if (remote) await unsupportedRemote();
      if (registration) onPending(await service.register({ ...values, captchaId: challenge.id }));
      else onLogin(await service.login({ ...values, captchaId: challenge.id }));
    } catch (error) {
      const failure = error instanceof FlowError ? error : new FlowError('network', '网络异常，请检查网络后重试');
      if (failure.field) setErrors(current => ({ ...current, [failure.field!]: failure.message }));
      else setGlobalError(failure.message);
      if (failure.code === 'email-unverified') setUnverified(true);
      if (failure.code === 'account-locked') setLoginLock({ identifier: values.identifier, until: failure.retryAt ?? Date.now() + 15 * 60_000 });
      setChallenge(service.getCaptcha()); setValues(current => ({ ...current, captcha: '' }));
      if (failure.code.startsWith('captcha')) captchaRef.current?.focus();
      notify(failure.message, 'error');
    } finally { setBusy(false); }
  }
  const renderText = (field: 'email' | 'username' | 'displayName' | 'identifier', label: string, placeholder: string, hint?: string) => <Field label={label} error={errors[field]} hint={hint}>
    <span className="checked-input"><input name={field} autoComplete={field === 'identifier' || field === 'username' ? 'username' : field === 'email' ? 'email' : 'nickname'} type={field === 'email' ? 'email' : 'text'} value={values[field]} placeholder={placeholder} maxLength={field === 'email' ? 254 : 128} onChange={event => change(field, event.target.value)} onBlur={() => void blur(field)} aria-invalid={!!errors[field]} />{checking[field] && <LoaderCircle size={17} className="spin" aria-label="正在检查是否可用" />}</span>
  </Field>;
  return <AuthFrame registration={registration}>
    <div className="auth-form-wrap">
      {registration && <button className="back-link" type="button" onClick={() => onNavigate('login')}><ArrowLeft size={16} />返回登录</button>}
      <span className="eyebrow">{registration ? 'BEGIN YOUR STORY' : 'WELCOME BACK'}</span>
      <h2 className="auth-title">{registration ? '写下你的名字' : '欢迎回到钟楼'}</h2>
      <p className="auth-subtitle">{registration ? '每一段传说，都需要一个新的名字。' : '入座之前，先让小镇记住你。'}</p>
      <div className="auth-mode"><ShieldCheck size={15} /><span>{remote ? '联网模式 · 服务尚未接入' : '本地演示 · 不会发送真实邮件'}</span><button type="button" onClick={() => { setRemote(!remote); setGlobalError(''); }}>{remote ? '切换演示' : '联网模式'}</button></div>
      <form onSubmit={submit} className="form-grid auth-form" noValidate>
        {registration ? <><div className="auth-form-pair">{renderText('email', '邮箱', 'you@example.com')}{renderText('username', '用户名', '4–20 位字母、数字或下划线')}</div>{renderText('displayName', '昵称', '希望大家如何称呼你', '2–16 个中英文、数字或下划线')}</> : renderText('identifier', '邮箱 / 用户名', '输入邮箱或用户名')}
        <Field label="密码" error={errors.password} hint={registration ? '8–32 位，包含大写字母、小写字母和数字' : undefined}><PasswordInput name="password" value={values.password} autoComplete={registration ? 'new-password' : 'current-password'} placeholder={registration ? '设置登录密码' : '输入密码'} onChange={event => change('password', event.target.value)} onBlur={() => void blur('password')} aria-invalid={!!errors.password} /></Field>
        {registration && <Field label="确认密码" error={errors.confirmation}><PasswordInput name="confirmation" autoComplete="new-password" value={values.confirmation} placeholder="再次输入密码" onChange={event => change('confirmation', event.target.value)} onBlur={() => void blur('confirmation')} /></Field>}
        <Field label="图形验证码" error={errors.captcha} hint="不区分大小写 · 5 分钟内有效"><div className="captcha-row"><input ref={captchaRef} name="captcha" autoComplete="off" value={values.captcha} maxLength={6} placeholder="输入右侧字符" onChange={event => change('captcha', event.target.value)} onBlur={() => void blur('captcha')} aria-invalid={!!errors.captcha} /><button type="button" className="captcha-image" onClick={refreshCaptcha} aria-label={`演示验证码 ${challenge.code}，点击换一张`}><svg viewBox="0 0 150 46" aria-hidden="true"><path d="M0 35 Q40 0 90 32 T150 15 M0 8 Q50 40 150 10" stroke="#77758d" fill="none" />{[...challenge.code].map((letter, index) => <text key={index} x={15 + index * 26} y={31 + index % 3} transform={`rotate(${index % 2 ? -9 : 6},${15 + index * 26},26)`} fontSize="25" fontFamily="Georgia" fill="#ead7ae">{letter}</text>)}</svg></button></div><button type="button" className="text-button captcha-refresh" onClick={refreshCaptcha}><RefreshCw size={12} />换一张</button></Field>
        {!registration && <div className="auth-form-extras"><span>安全进入，只需片刻。</span><button type="button" className="text-button" onClick={() => notify('忘记密码功能开发中，敬请期待')}>忘记密码？</button></div>}
        {globalError && <p className="inline-error" role="alert">{globalError}</p>}
        {unverified && <button type="button" className="text-button" onClick={async () => { const pending = await service.verificationFor(values.identifier); if (pending) onPending(pending); else notify('未找到验证信息，请重新注册演示账号', 'error'); }}>重新发送验证邮件</button>}
        <button type="submit" className="button button--primary button--wide auth-submit" disabled={!valid || busy || !!locked || Object.values(checking).some(Boolean)}>{busy ? <LoaderCircle size={18} className="spin" /> : null}{locked ? `${Math.ceil(locked / 60)} 分钟后可重试` : busy ? (registration ? '正在创建…' : '正在登录…') : registration ? '创建账号' : '登录钟楼'}{!busy && !locked && <ArrowRight size={18} />}</button>
      </form>
      <p className="auth-switch">{registration ? '已有账号？' : '没有账号？'}<button type="button" className="text-button" onClick={() => onNavigate(registration ? 'login' : 'register')}>{registration ? '立即登录' : '立即注册'}</button></p>
      {!registration && <><div className="auth-or"><span />或者，从故事开始<span /></div><button className="button button--secondary button--wide experience-button" type="button" onClick={onExperience}>体验对局<ArrowRight size={17} /></button><p className="auth-experience-note">无需注册，体验说书人与玩家的完整视角</p><details className="demo-credentials"><summary>使用演示账号登录</summary><p>用户名 traveler · 密码 Ticktale2026</p><button className="text-button" type="button" onClick={() => { change('identifier', 'traveler'); change('password', 'Ticktale2026'); }}>填入演示账号</button></details></>}
      <p className="auth-privacy">本地演示数据仅在此浏览器标签页中使用。请勿填写真实密码。</p>
    </div>
  </AuthFrame>;
}

export function VerificationPage({ pending, service, onPending, onNavigate, notify }: { pending: PendingVerification | null; service: DemoTransport; onPending: (pending: PendingVerification) => void; onNavigate: (page: AccountPage) => void; notify: Notify }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remaining = useCountdown(pending?.resendAt ?? 0);
  async function verify() {
    if (!pending || busy) return;
    setBusy(true);
    try { await service.verifyEmail(pending.token); notify('邮箱验证成功，请登录', 'success'); onNavigate('login'); }
    catch (failure) { const message = failure instanceof Error ? failure.message : '验证失败，请稍后重试'; setError(message); notify(message, 'error'); }
    finally { setBusy(false); }
  }
  return <AuthFrame><div className="auth-form-wrap verification-page"><div className="verification-seal"><MailCheck size={42} strokeWidth={1.2} /></div><span className="eyebrow">ONE LAST STEP</span><h2 className="auth-title">{error || '让故事有一个回音'}</h2>
    {pending ? <><p>已为 <strong>{maskEmail(pending.email)}</strong> 生成演示验证链接。请在 <strong>30 分钟</strong> 内完成验证。</p><div className="demo-notice"><ShieldCheck size={20} /><p>这是本地邮箱验证演示，<strong>没有发送真实邮件</strong>。点击下方按钮模拟打开邮件中的验证链接。</p></div><button type="button" className="button button--primary button--wide" onClick={() => void verify()} disabled={busy}>{busy && <LoaderCircle size={17} className="spin" />}模拟打开验证链接</button><button type="button" className="button button--ghost button--wide" disabled={busy || remaining > 0} onClick={async () => { setBusy(true); try { onPending(await service.resendVerification(pending.email)); setError(''); notify('已重新生成本地演示验证链接', 'success'); } catch (failure) { notify(failure instanceof Error ? failure.message : '重发失败', 'error'); } finally { setBusy(false); } }}>{remaining ? `${remaining} 秒后可重新发送` : '未收到邮件？重新生成验证链接'}</button></> : <p className="inline-error">验证链接无效，请返回注册页重新开始。</p>}
    <button type="button" className="back-link" onClick={() => onNavigate('login')}><ArrowLeft size={16} />返回登录</button>
  </div></AuthFrame>;
}
