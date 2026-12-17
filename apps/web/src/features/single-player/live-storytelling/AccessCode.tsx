import { useEffect, useRef, useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { SimulationSession } from '../session';
import { useGuestExit } from '../guest';

export function AccessCode({ session, setup, onCancel, onSuccess }: {
  session: SimulationSession; setup: boolean; onCancel(): void; onSuccess(): void;
}) {
  const exitGuest = useGuestExit();
  const passwordOnly = !exitGuest && !setup && session.getSnapshot().state.livePinSet === false;
  const [recover, setRecover] = useState(passwordOnly);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, [recover, error]);
  const ready = recover ? !!code : /^\d{4}$/.test(code);
  const title = setup ? '设置本局解锁码' : recover ? '使用账号密码返回' : '返回说书人';
  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const { state } = await session.live(setup ? { type: 'lock', pin: code }
        : recover ? { type: 'unlock', password: code } : { type: 'unlock', pin: code });
      if (!!state.liveLocked !== setup) throw new Error('请重试');
      onSuccess();
    } catch (e) {
      setCode('');
      setError(e instanceof Error ? e.message : '请重试');
    } finally { setBusy(false); }
  }
  return <div className="live-privacy"><Modal title={title} dismissible={setup && !busy} onClose={onCancel}>
    <form className="live-passcode" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <p>{setup ? '设置 4 位数字，收回设备时用它解锁。' : recover ? '输入账号密码，返回本局魔典。' : '输入本局的 4 位解锁码。'}</p>
      <label className={recover ? 'live-password' : 'live-pin'}>
        <input ref={input} type="password" autoComplete={recover ? 'current-password' : 'off'}
          inputMode={recover ? 'text' : 'numeric'} readOnly={busy} aria-invalid={!!error}
          aria-label={recover ? '账号密码' : '本局解锁码'} placeholder={recover ? '账号密码' : undefined}
          value={code} onChange={e => {
            setError('');
            setCode(recover ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 4));
          }} />
        {!recover && [0, 1, 2, 3].map(i => <span key={i} aria-hidden="true" data-current={i === code.length}>
          {i < code.length ? '●' : ''}
        </span>)}
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="button button--primary" disabled={busy || !ready}>{setup ? '设码并遮屏' : '解锁'}</button>
      {!setup && exitGuest && <button type="button" className="button button--ghost" disabled={busy} onClick={exitGuest}>忘记解锁码，结束体验</button>}
      {!setup && !exitGuest && !passwordOnly && <button type="button" className="button button--ghost" disabled={busy}
        onClick={() => { setRecover(!recover); setCode(''); setError(''); }}>{recover ? '使用解锁码' : '忘记解锁码'}</button>}
    </form>
  </Modal></div>;
}
