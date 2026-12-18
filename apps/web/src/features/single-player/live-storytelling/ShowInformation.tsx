import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { useLive } from './context';
import { RecipientContent, type Presentation } from './presentation';
import { notify } from '../../../shared/ui/useToast';

type Props = {
  seat: number;
  phaseKey?: string;
  messageKey?: string;
  stepControls?: ReactNode;
  onHandoff?(): void;
};

export function ShowInformation({ seat, phaseKey, messageKey, onHandoff, stepControls }: Props) {
  const live = useLive()!;
  const screen = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [answer, setAnswer] = useState<Presentation | null>();
  useEffect(() => () => request.current?.abort(), []);

  function cover() {
    request.current?.abort();
    setAnswer(null);
  }

  async function show(handoff: boolean) {
    if (live.busy || live.isShielded() || screen.current?.open) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    if (!handoff) {
      setAnswer(undefined);
      screen.current?.showModal();
      for (const event of ['pointerup', 'pointercancel', 'blur', 'offline', 'pagehide']) {
        window.addEventListener(event, cover, { signal });
      }
      window.addEventListener('keyup', event => {
        if (event.key === 'Enter' || event.key === ' ') cover();
      }, { signal });
      document.addEventListener('visibilitychange', cover, { signal });
    }
    try {
      // Host and recipient projection IDs differ. Only render the recipient's own copy.
      const entries = await live.read(seat);
      if (signal.aborted || live.isShielded()) return;
      const result = entries.find(item => item.sessionId === live.state.id && item.seat === seat && item.info
        && (messageKey ? item.info.phaseKey === phaseKey && item.messageKey === messageKey
          : item.info.id === 'current-identity'));
      if (!result) throw new Error('玩家信息已变化，请重新选择。');
      if (handoff) {
        onHandoff?.();
        live.show(result);
      } else setAnswer(result);
    } catch (error) {
      if (signal.aborted) return;
      if (!handoff) cover();
      notify(error instanceof Error ? error.message : '读取失败，请重试。', 'error');
    }
  }

  const transfer = <button type="button" className="live-transfer" disabled={live.busy} onClick={() => void show(true)}>
    <LockKeyhole size={14} />交由玩家查看
  </button>;
  return <div className="live-show">
    {!onHandoff && transfer}
    <button type="button" className="live-hold" aria-disabled={live.busy} onContextMenu={e => e.preventDefault()}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0 || live.busy) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        void show(false);
      }}
      onLostPointerCapture={() => { if (screen.current?.open) cover(); }}
      onKeyDown={e => {
        if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); void show(false); }
      }}>
      <Eye size={18} />按住给 {seat} 号看
    </button>
    {onHandoff && transfer}
    {stepControls}
    <dialog className="live-screen live-handoff" ref={screen} aria-label="持机展示"
      onCancel={e => { e.preventDefault(); cover(); }} onContextMenu={e => e.preventDefault()}>
      {answer === null ? <div><EyeOff size={38} /><p>已遮屏</p>
        <button type="button" onClick={() => screen.current?.close()}>返回主持</button></div>
        : answer ? <RecipientContent content={answer} /> : <span role="status">正在读取…</span>}
    </dialog>
  </div>;
}
