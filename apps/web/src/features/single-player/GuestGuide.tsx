import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronLeft, ChevronRight, CircleHelp, X } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import type { RoomSnapshot } from '../game/model';
import { previewSnapshot } from './GuestTourPreview';

const hiddenKey = 'ticktale.guest.hideTutorial';
function isHidden() {
  try { return localStorage.getItem(hiddenKey) === '1'; } catch { return false; }
}

export function GuestGuide({ start }: { start(): void }) {
  const [hidden, setHidden] = useState(isHidden);
  function hide() {
    setHidden(true);
    try { localStorage.setItem(hiddenKey, '1'); } catch { /* 内置浏览器可能禁用存储。 */ }
  }
  if (hidden) return null;
  return <span className="guest-tutorial">
    <button type="button" aria-label="新手教程" aria-haspopup="dialog" onClick={start}>
      <BookOpen size={16} /><span><span className="guest-tutorial__prefix">新手</span>教程</span>
    </button>
    <button type="button" aria-label="隐藏新手教程入口" onClick={hide}><X size={15} /></button>
  </span>;
}

const steps = [
  { scene: 'deal', target: '.setup-readiness > button', title: '选本排座并分发',
    tip: '选内置剧本或自定义拼板，可一键随机预设，也能点圆桌座位微调，核对后点「核对并分发角色」。' },
  { scene: 'identity', target: '.decisions-panel .live-tool', title: '逐一给玩家看身份',
    tip: '分发后点「给玩家看」向每人展示身份。全员确认并闭眼后，点「进入首夜」。' },
  { scene: 'poison', target: '.action-deck__tabs-row', title: '按夜序代录行动',
    tip: '顶部是从左到右的夜晚顺序。唤醒对应座位，点选目标后点「记录选择」，右上角可查角色能力。' },
  { scene: 'confirm', target: '.action-shell__choice', title: '核对参考并确认信息',
    tip: '金色「真」标出系统算出的真实结果，留意醉毒等提示，选定后点「确认信息」生成展示卡。' },
  { scene: 'show', target: '.action-shell__footer', title: '按住展示，松手遮屏',
    tip: '按住给对应玩家看信息，松手自动遮屏；也可「交由玩家查看」。夜晚走完后点「进入白天」。' },
  { scene: 'vote', target: '.live-ballots', title: '白天提名与计票',
    tip: '讨论结束开放提名，按现场举手逐席记录（误录可撤销），完成计票并处决后进入下一夜。' },
] as const;

export function guestTourStep(index: number, room: RoomSnapshot) {
  const step = steps[index]!;
  const snapshot = previewSnapshot(step.scene, room);
  const tab = snapshot.phase === 'day' ? 'vote' : snapshot.phase === 'night' || step.scene === 'identity' ? 'decisions' : 'settings';
  return { ...step, index, snapshot, tab, table: false } as const;
}

type Tour = ReturnType<typeof guestTourStep>;

export function GuestTour({ step, navigate }: { step: Tour; navigate(index?: number): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const last = step.index === steps.length - 1;
  const phase = step.snapshot.phase === 'setup' ? '开局' : step.snapshot.phase === 'night' ? '首夜' : '白天';

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    next.current?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  useLayoutEffect(() => {
    const frame = ring.current!;
    const note = card.current!;
    const panel = document.querySelector<HTMLElement>(step.table ? '[data-guest-preview="table"]' : '[data-guest-preview="dynamic"]');
    const target = panel?.querySelector<HTMLElement>(step.target);
    if (!panel || !target) return;
    function position() {
      if (!target || !panel) return;
      const bounds = panel.getBoundingClientRect();
      const width = note.offsetWidth;
      const onLeft = bounds.left >= width + 32;
      const onRight = innerWidth - bounds.right >= width + 32;
      const side = onLeft || onRight;
      const height = note.offsetHeight;
      // 手机让示例面板自己滚动，给底部讲解留出位置，不滚动真实面板。
      const space = side || step.table ? 0 : height + 28;
      panel.style.setProperty('--tour-space', space + 'px');
      let rect = target.getBoundingClientRect();
      const bottom = Math.min(bounds.bottom, innerHeight - space);
      const delta = Math.min(rect.top - bounds.top - 9, Math.max(0, rect.bottom - bottom + 9));
      if (!step.table && Math.abs(delta) > 1) {
        panel.scrollTop += delta;
        rect = target.getBoundingClientRect();
      }
      const label = target.querySelector('.seat-labels')?.getBoundingClientRect();
      const left = Math.max(3, Math.min(rect.left, label?.left ?? rect.left) - 5);
      const top = Math.max(3, rect.top - 5);
      const right = Math.min(innerWidth - 3, Math.max(rect.right, label?.right ?? rect.right) + 5);
      const end = Math.min(innerHeight - 3, Math.max(rect.bottom, label?.bottom ?? 0) + 5);
      Object.assign(frame.style, {
        left: left + 'px', top: top + 'px', width: right - left + 'px', height: end - top + 'px',
      });
      const x = onLeft ? bounds.left - width - 24 : onRight ? bounds.right + 24 : (innerWidth - width) / 2;
      const y = side ? Math.max(12, Math.min(innerHeight - 12, innerHeight / 2 + 110) - height)
        : end + height + 24 <= innerHeight ? innerHeight - height - 12 : 12;
      note.style.left = x + 'px';
      note.style.top = y + 'px';
    }
    position();
    const resize = new ResizeObserver(position);
    for (const element of [panel, target, note]) resize.observe(element);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.addEventListener('transitionend', position, true);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('transitionend', position, true);
    };
  }, [step.index, step.table, step.target]);

  // 透明全屏层拦截全部点击和键盘焦点，包括高亮框内的示例控件。
  return createPortal(<dialog ref={dialog} className="guest-tour" aria-label="新手教程"
    onCancel={event => { event.preventDefault(); navigate(); }}>
    <div ref={ring} className="guest-tour__ring" aria-hidden="true" />
    <aside ref={card} className="guest-tour__note" aria-label="新手教程">
      <div className="guest-tour__progress">
        <span><BookOpen size={16} />{phase} · {step.index + 1} / {steps.length}</span>
        <button type="button" onClick={() => navigate()}>跳过教程</button>
      </div>
      <div aria-live="polite" aria-atomic="true"><h2>{step.title}</h2><p>{step.tip}</p></div>
      <div className="guest-tour__actions">
        {step.index > 0 && <button type="button" onClick={() => navigate(step.index - 1)}><ChevronLeft size={16} />上一步</button>}
        <button type="button" ref={next} onClick={() => navigate(last ? undefined : step.index + 1)}>
          {last ? '完成教程' : '下一步'}{!last && <ChevronRight size={16} />}
        </button>
      </div>
    </aside>
  </dialog>, document.body);
}

export function GuestHelp({ start }: { start?: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}><CircleHelp size={16} />体验说明</button>
    {open && <Modal title="游客体验说明" onClose={() => setOpen(false)}
      footer={start && <button type="button" className="button button--primary" onClick={() => { setOpen(false); start(); }}>查看新手教程</button>}>
      <div className="game-stack">
        <p>一台设备就能主持整桌游戏。请保持联网，其他玩家不用登录。</p>
        <p>您可以选择现有剧本，也可以自己搭配角色。自定义剧本会随本局一起保留。</p>
        <p>在同一浏览器刷新即可继续。离开 1 小时、结束体验或服务重启后，临时对局会清除。</p>
        <p>想长期保留进度，欢迎登录后在「说书助手」里新建对局。</p>
      </div>
    </Modal>}
  </>;
}
