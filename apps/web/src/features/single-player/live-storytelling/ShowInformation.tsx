import { useCopy } from '../../../shared/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useLive } from './context';
import { preventHoldMenu, RecipientContent, type Presentation } from './presentation';
import { notify } from '../../../shared/ui/useToast';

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
    for (const event of ['pointerup', 'pointercancel', 'blur', 'offline', 'pagehide']) {
      window.addEventListener(event, cover, { signal });
    }
    window.addEventListener('keyup', event => {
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
    <button type="button" className="live-hold" aria-disabled={live.busy} ref={preventHoldMenu}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0 || live.busy) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        void show();
      }}
      onLostPointerCapture={() => { if (screen.current?.open) cover(); }}
      onKeyDown={e => {
        if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); void show(); }
      }}>
      <Eye size={18} aria-hidden="true" />
      {identity ? '按住展示身份' : <>按住给 {seat} 号看</>}
    </button>
    {stepControls}
    <dialog className="live-screen live-handoff" ref={screen} aria-label="持机展示"
      onCancel={e => { e.preventDefault(); cover(); }} onContextMenu={e => e.preventDefault()}>
      {answer === null ? <div><EyeOff size={38} /><p>{t('已遮屏')}</p>
        <button type="button" onClick={() => screen.current?.close()}>返回主持</button></div>
        : answer ? <RecipientContent content={answer} showAbility={showAbility} /> : <span role="status">{t('正在读取…')}</span>}
    </dialog>
  </div>;
}
