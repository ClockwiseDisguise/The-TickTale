import { useCopy } from '../../../shared/i18n';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useLive } from './context';
import { preventHoldMenu, RecipientContent, type Presentation } from './presentation';
import { notify } from '../../../shared/ui/useToast';

const presentationMode = new EventTarget();
function subscribeMode(update: () => void) {
  presentationMode.addEventListener('change', update);
  window.addEventListener('storage', update);
  return () => {
    presentationMode.removeEventListener('change', update);
    window.removeEventListener('storage', update);
  };
}
function useTapDisplay() {
  return useSyncExternalStore(subscribeMode, () => localStorage.getItem('ticktale.live.presentation') !== 'hold');
}
export function PresentationSettings() {
  const tap = useTapDisplay();
  return <div className="table-config__row live-mode-row">
    <span><Eye size={16} aria-hidden="true" />信息展示</span>
    <div className="theme-options live-display-mode" role="radiogroup" aria-label="信息展示">
    {(['点击', '按住'] as const).map((name, index) =>
      <label key={name} title={index ? '按住展示，松手立即遮屏。' : '点一下展示，再点屏幕遮住信息。'}>
        <input className="sr-only" type="radio" name="presentation" aria-label={name + '展示'}
          checked={tap === (index === 0)} onChange={() => {
            localStorage.setItem('ticktale.live.presentation', index ? 'hold' : 'tap');
            presentationMode.dispatchEvent(new Event('change'));
          }} />
        <span>{name}展示</span>
      </label>)}
    </div>
  </div>;
}

type Props = {
  seat: number;
  phaseKey?: string;
  cardId?: string;
  messageKey?: string;
  identity?: boolean;
  showAbility?: boolean;
  stepControls?: ReactNode;
};

export function ShowInformation({ seat, phaseKey, cardId, messageKey, identity, showAbility, stepControls }: Props) {
  const { t } = useCopy();
  const live = useLive()!;
  const tap = useTapDisplay();
  const screen = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [answer, setAnswer] = useState<Presentation | null>();
  useEffect(() => () => request.current?.abort(), []);

  function cover() {
    request.current?.abort();
    setAnswer(null);
  }

  async function show() {
    if (live.busy || live.isShielded() || screen.current?.open) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setAnswer(undefined);
    screen.current?.showModal();
    for (const event of [...(tap ? [] : ['pointerup']), 'pointercancel', 'blur', 'offline', 'pagehide']) {
      window.addEventListener(event, cover, { signal });
    }
    if (!tap) window.addEventListener('keyup', event => {
      if (event.key === 'Enter' || event.key === ' ') cover();
    }, { signal });
    document.addEventListener('visibilitychange', cover, { signal });
    try {
      // Host and recipient projection IDs differ. Only render the recipient's own copy.
      const entries = await live.read(seat);
      if (signal.aborted || live.isShielded()) return;
      const result = entries.find(item => item.sessionId === live.state.id && item.seat === seat && item.info
        && (!cardId || item.info.id === cardId)
        && (messageKey ? item.info.phaseKey === phaseKey && item.messageKey === messageKey
          : item.info.id === 'current-identity'));
      if (!result) throw new Error('玩家信息已变化，请重新选择。');
      setAnswer(result);
    } catch (error) {
      if (signal.aborted) return;
      cover();
      notify(error instanceof Error ? error.message : '读取失败，请重试。', 'error');
    }
  }

  return <div className="live-show">
    <button type="button" className="live-hold" aria-disabled={live.busy} ref={tap ? undefined : preventHoldMenu}
      onClick={tap ? () => void show() : undefined}
      onPointerDown={e => {
        if (tap || !e.isPrimary || e.button !== 0 || live.busy) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        void show();
      }}
      onLostPointerCapture={() => { if (!tap && screen.current?.open) cover(); }}
      onKeyDown={e => {
        if (!tap && !e.repeat && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); void show(); }
      }}>
      <Eye size={18} aria-hidden="true" />
      {identity ? (tap ? '点击展示身份' : '按住展示身份') : <>{tap ? '点击' : '按住'}给 {seat} 号看</>}
    </button>
    {stepControls}
    <dialog className="live-screen live-handoff" ref={screen} aria-label="持机展示"
      onClick={() => { if (tap && answer !== null) cover(); }}
      onCancel={e => { e.preventDefault(); cover(); }} onContextMenu={e => e.preventDefault()}>
      {answer === null ? <div><EyeOff size={38} /><p>{t('已遮屏')}</p>
        <button type="button" onClick={() => screen.current?.close()}>返回主持</button></div>
        : answer ? <div className="live-answer"><RecipientContent content={answer} showAbility={showAbility} />
            {tap && <button type="button"><EyeOff size={18} />轻点任意处隐藏</button>}</div>
        : <span role="status">{t('正在读取…')}</span>}
    </dialog>
  </div>;
}
