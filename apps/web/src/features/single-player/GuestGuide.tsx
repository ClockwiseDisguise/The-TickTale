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
  { scene: 'script', target: '.pick-quick', title: '选一个故事开场',
    tip: '这次用《暗流涌动》带你主持一局。一路点「下一步」就能看完，演示不会改动你的对局。' },
  { scene: 'seats', target: '.setup-seats > .button-row', title: '按到场人数安排座位',
    tip: '这桌有 5 位玩家。人数定好后，「随机预设角色」能一次排好整桌身份。' },
  { scene: 'table', target: '.seat-position[data-seat-id="2"]', title: '在圆桌上核对身份',
    tip: '2 号分到了占卜师。开局前点座位，就能选择或更换角色。' },
  { scene: 'deal', target: '.setup-readiness > button', title: '核对后再分发',
    tip: '回到设置，核对座次、角色和开局选择。确认分发后座次就锁定了。' },
  { scene: 'identity', target: '.decisions-panel .live-tool', title: '让每个人只看自己的身份',
    tip: '用「给玩家看」逐一展示身份。等所有人看完，请大家闭眼，再点「进入首夜」。' },
  { scene: 'poison', target: '.action-deck__tabs-row', title: '按队列主持首夜',
    tip: '从左到右是今晚的行动顺序。点角色可以翻看行动卡，「回到当前行动」能接着主持。' },
  { scene: 'poison', target: '.action-shell__header', title: '先核对角色和座位',
    tip: '第一张卡是 5 号投毒者。唤醒 5 号，记录他选的 1 号，再请他闭眼。右侧信息图标可以查看角色能力。' },
  { scene: 'empathy', target: '.action-shell__choice', title: '告诉共情者一个数字',
    tip: '轮到 3 号共情者。两位邻座中只有 4 号是邪恶玩家，所以选 1。确认信息后，私下告诉 3 号这个数字。' },
  { scene: 'pick', target: '.action-shell__choice', title: '代录占卜师的选择',
    tip: '按提示设好干扰项，再唤醒 2 号占卜师。他指了 1 号和 4 号。从选择区进入圆桌，选中两人后点「记录选择」。' },
  { scene: 'confirm', target: '.action-shell__footer', title: '核对答案，生成展示卡',
    tip: '4 号是小恶魔，所以答案是「有」。金色「真」标出真实结果。核对特殊效果后，用「确认信息」生成展示卡。' },
  { scene: 'show', target: '.action-shell__footer', title: '只把答案给 2 号看',
    tip: '按住展示，松手就会遮屏。也可以「交由玩家查看」。告知后请 2 号闭眼，再继续下一步。' },
  { scene: 'dawn', target: '.live-night-tools .button', title: '夜间行动全部完成',
    tip: '队列里的三个角色都已行动。确认没有遗漏的信息后，进入白天，请所有玩家睁眼。' },
  { scene: 'chat', target: '.voting-action-controls', title: '小镇醒来了',
    tip: '先公布昨夜的消息，给大家留出讨论时间。讨论结束后，在投票面板开放提名。' },
  { scene: 'nominations', target: '.live-nomination', title: '记下谁提名了谁',
    tip: '先选提名人，再选被提名人。这次是 2 号提名 5 号。确认提名，让双方发言，再开始投票。' },
  { scene: 'vote', target: '.live-ballots', title: '按现场举手情况计票',
    tip: '按座位记录举手，误录可以撤销。这次有 3 人举手，达到处决门槛。核对后点「完成计票」。' },
  { scene: 'execution', target: '.voting-session', title: '确认处决，进入下一夜',
    tip: '5 号暂时待处决。等大家不再提名，结束提名并核对最终人选。确认处决后，若游戏继续，就进入下一夜，按队列主持。' },
] as const;

export function guestTourStep(index: number, room: RoomSnapshot) {
  const step = steps[index]!;
  const snapshot = previewSnapshot(step.scene, room);
  const tab = snapshot.phase === 'day' ? 'vote' : snapshot.phase === 'night' || step.scene === 'identity' ? 'decisions' : 'settings';
  return { ...step, index, snapshot, tab, table: step.scene === 'table' } as const;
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
        <span><BookOpen size={16} />{phase} · {step.index + 1} / {steps.length} · 只读演示</span>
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
