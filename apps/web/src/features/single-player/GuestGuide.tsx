import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronLeft, ChevronRight, CircleHelp, X } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import type { RoomSnapshot } from '../game/model';
import { previewSnapshot } from './GuestTourPreview';

type TutorialMode = 'guest' | 'live' | 'manual';

export function TutorialButton({ start, mode, ownerId }: { start(): void; mode: TutorialMode; ownerId?: string }) {
  const hiddenKey = mode === 'guest' ? 'ticktale.guest.hideTutorial' : `ticktale.${mode}.hideTutorial:${ownerId}`;
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(hiddenKey) === '1'; } catch { return false; }
  });
  function hide() {
    setHidden(true);
    try { localStorage.setItem(hiddenKey, '1'); } catch { /* 内置浏览器可能禁用存储。 */ }
  }
  if (hidden) return null;
  return <span className="guest-tutorial" data-mode={mode}>
    <button type="button" aria-label="新手教程" aria-haspopup="dialog" onClick={start}>
      <BookOpen size={16} /><span><span className="guest-tutorial__prefix">新手</span>教程</span>
    </button>
    <button type="button" aria-label="隐藏新手教程入口" onClick={hide}><X size={15} /></button>
  </span>;
}

const liveSteps = [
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
  { scene: 'vote', target: '.live-vote-list', title: '白天提名与计票',
    tip: '依次点选提名人和被提名人，点上方对应位置可重选。投票时点亮举手的座位，再点「完成计票」。' },
] as const;

const manualSteps = [
  { scene: 'deal', target: '.setup-readiness > button', title: '用说书人视角开局',
    tip: '在「对局设置」选择剧本和人数，虚拟玩家会自动入座。随机预设角色，或点圆桌上的座位逐个选角，核对后分发。' },
  { scene: 'actors', target: '.single-player-actor-list', title: '切换身份，查看各自的牌',
    tip: '在左侧「切换身份」选择玩家，打开「我的角色」查看身份。手机点左上角两条横线展开侧栏。切回说书人，在待办中进入首夜。' },
  { scene: 'tasks', target: '.single-player-tasks', title: '跟着待办完成行动',
    tip: '点玩家的待办会切到对应视角。例如占卜师要选两名玩家，选好后提交，再处理说书人的待办。' },
  { scene: 'confirm', target: '.action-shell__choice', title: '以说书人身份裁决',
    tip: '在「能力决策」核对系统标出的真实结果，考虑中毒或醉酒后确认信息。处理完夜间待办，点「确认结算，进入白天」。' },
  { scene: 'dayTasks', target: '.single-player-tasks', title: '推进白天与投票',
    tip: '从待办进入提名，切换玩家发起提名并逐席投票。确认推进后结算处决，进入下一夜。模拟对局不计入正式战绩。' },
] as const;

export function tutorialStep(index: number, room: RoomSnapshot, mode: TutorialMode) {
  const steps = mode === 'manual' ? manualSteps : liveSteps;
  const step = steps[index]!;
  const snapshot = previewSnapshot(step.scene, room);
  const tab = snapshot.phase === 'day' ? 'vote' : snapshot.phase === 'night' || step.scene === 'identity' ? 'decisions' : 'settings';
  const tip = mode === 'live' && step.scene === 'deal'
    ? '点「切换存档」可新建或继续对局。选择剧本和人数，随机预设或点座位单独选角，核对后分发。进度会自动保存到账号。'
    : step.tip;
  return { ...step, tip, index, total: steps.length, snapshot, tab, table: false } as const;
}

type Tour = ReturnType<typeof tutorialStep>;

export function GuestTour({ step, navigate }: { step: Tour; navigate(index?: number): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const last = step.index === step.total - 1;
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
        <span><BookOpen size={16} />{phase} · {step.index + 1} / {step.total}</span>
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
        <p>中途离开后，请在 1 小时内用同一浏览器继续本局。</p>
        <p>想长期保留进度，可以登录后在「线下说书」里开局。</p>
      </div>
    </Modal>}
  </>;
}
