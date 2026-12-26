import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import type { RoomSnapshot } from '../game/model';
import { previewSnapshot } from './GuestTourPreview';

type TutorialMode = 'guest' | 'live' | 'manual';

const hintSeenKey = 'ticktale.guest.tutorialHintSeen';

export function GuestTutorialHint({ start, menu }: { start(): void; menu: RefObject<HTMLButtonElement | null> }) {
  const [visible, setVisible] = useState(false);
  const hint = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 工作台成功打开才记录。用户即使直接刷新，下次也不再提示。
    try {
      if (localStorage.getItem(hintSeenKey) === '1' || localStorage.getItem('ticktale.guest.hideTutorial') === '1') return;
      localStorage.setItem(hintSeenKey, '1');
      setVisible(true);
    } catch { /* 无法保存时只保留菜单里的教程，避免反复打扰。 */ }
  }, []);

  function dismiss() {
    setVisible(false);
    menu.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!visible) return;
    function outside(event: MouseEvent) {
      if (!hint.current?.contains(event.target as Node)) setVisible(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') dismiss();
    }
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [visible, menu]);

  if (!visible) return null;
  return <div className="guest-tutorial-hint" ref={hint} role="group" aria-label="新手提示">
    <span>第一次使用？</span>
    <button type="button" aria-haspopup="dialog" onClick={() => { dismiss(); start(); }}>
      查看新手教程<ArrowRight size={16} aria-hidden="true" />
    </button>
    <button type="button" aria-label="关闭新手提示" onClick={dismiss}><X size={17} aria-hidden="true" /></button>
  </div>;
}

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

const playSteps = [
  { scene: 'identity', target: '.decisions-panel .live-tool', title: '逐一给玩家看身份',
    tip: '从 1 号开始。点「给玩家看」，选 1 号，按住「当前身份」旁的按钮，只给他看。',
    action: '其他玩家也这样看牌。等大家都看完，请他们闭眼，再点「进入首夜」。' },
  { scene: 'poison', target: '.action-shell__header', title: '按顺序叫醒玩家',
    tip: '卡片上写着「唤醒 5 号」。只叫醒 5 号投毒者，让他指出今晚想给谁下毒。',
    action: '如果他指向 1 号，你就选 1 号，点「记录选择」，再请他闭眼。' },
  { scene: 'confirm', target: '.action-shell__choice', title: '核对占卜师的答案',
    tip: '2 号占卜师选了 1 号和 4 号，想知道其中有没有恶魔。这局 4 号就是小恶魔。',
    action: '所以「有」旁边标了「真」。选「有」，再点「确认信息」。' },
  { scene: 'show', target: '.live-hold', title: '只让 2 号看到答案',
    tip: '先按住高亮按钮，等答案出现，再给 2 号看。',
    action: '他看完后，松开手指，答案就会自动隐藏。' },
  { scene: 'nominations', target: '.live-nomination', title: '记下谁提名了谁',
    tip: '白天讨论结束后，2 号说「我提名 5 号」。这时 2 号是提名人，5 号是被提名人。',
    action: '先点 2 号，再点 5 号。核对顺序后，点「确认提名」。' },
  { scene: 'vote', target: '.live-vote-list', title: '谁举手，就点谁的座位',
    tip: '这次 1、2、3 号举手，你就点亮这三个座位。点错了可以「撤销」。',
    action: '这次应该有 3 票。核对票数后，点「完成计票」。' },
] as const;

const guestSteps = [
  { scene: 'script', target: '.pick-current', title: '你来主持，先选剧本',
    tip: '你是说书人，负责用这台手机主持游戏。先点「选择剧本」，这次选《暗流涌动》。',
    action: '只需点「下一步」，演示不会改动本局。' },
  { scene: 'deal', target: '.setup-readiness > button', title: '给每个座位分配角色',
    tip: '这桌有 5 名玩家，按座位顺序编为 1 到 5 号。说书人不占座，所以「座位人数」填 5。',
    action: '点「随机预设角色」，再点「核对并分发角色」。检查名单后再确认。' },
  ...playSteps,
] as const;

const liveSteps = [
  { scene: 'deal', target: '.setup-readiness > button', title: '选择剧本，分配角色',
    tip: '点「切换存档」可新建或继续对局。选好剧本，把座位人数设为玩家人数，不算说书人。',
    action: '点「随机预设角色」，再点「核对并分发角色」。进度会自动保存到账号。' },
  ...playSteps,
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
  const steps = mode === 'manual' ? manualSteps : mode === 'guest' ? guestSteps : liveSteps;
  const step = steps[index]!;
  const snapshot = previewSnapshot(step.scene, room);
  const tab = snapshot.phase === 'day' ? 'vote' : snapshot.phase === 'night' || step.scene === 'identity' ? 'decisions' : 'settings';
  return { ...step, index, total: steps.length, snapshot, tab, table: false } as const;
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
        <span><BookOpen size={16} />{phase}演示 · {step.index + 1} / {step.total}</span>
        <button type="button" onClick={() => navigate()}>跳过教程</button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h2>{step.title}</h2>
        <p>{step.tip}</p>
        {'action' in step && <p className="guest-tour__action">{step.action}</p>}
      </div>
      <div className="guest-tour__actions">
        {step.index > 0 && <button type="button" onClick={() => navigate(step.index - 1)}><ChevronLeft size={16} />上一步</button>}
        <button type="button" ref={next} onClick={() => navigate(last ? undefined : step.index + 1)}>
          {last ? '完成教程' : '下一步'}{!last && <ChevronRight size={16} />}
        </button>
      </div>
    </aside>
  </dialog>, document.body);
}

export function GuestHelp({ start, onClose }: { start?: () => void; onClose(): void }) {
  return <Modal title="游客体验说明" onClose={onClose}
    footer={start && <button type="button" className="button button--primary" onClick={() => { onClose(); start(); }}>查看新手教程</button>}>
    <div className="game-stack">
      <p>一台设备就能主持整桌游戏。请保持联网，其他玩家不用登录。</p>
      <p>您可以选择现有剧本，也可以自己搭配角色。自定义剧本会随本局一起保留。</p>
      <p>游客进度保留 24 小时。退出时可以保留进度，用同一浏览器继续本局。清除本局或网站数据后无法恢复。</p>
      <p>管理员可查看近 90 天的操作和对局复盘，包括席位、角色、昼夜进度、提名、投票和结算。</p>
      <p>想长期保留进度，可以登录后在「线下说书」里开局。</p>
    </div>
  </Modal>;
}
