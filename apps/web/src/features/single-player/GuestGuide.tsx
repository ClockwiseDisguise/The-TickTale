import { useCopy } from '../../shared/i18n';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, BookOpen, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { http } from '../../shared/http';
import type { BeginSelection } from '../game/selection/types';
import type { RoomSnapshot } from '../game/model';
import { previewSnapshot } from './GuestTourPreview';

type TutorialMode = 'guest' | 'live' | 'manual';

function alreadyShownLocally(ownerId: string) {
  // 旧版浏览器记录仅用于首次迁移。禁用本地存储时仍可按账号判断。
  try {
    return localStorage.getItem(`ticktale.live.tutorialHintSeen:${ownerId}`) === '1'
      || localStorage.getItem(`ticktale.live.hideTutorial:${ownerId}`) === '1';
  } catch { return false; }
}

function firstGuestHint(key: string) {
  try {
    if (localStorage.getItem(key) === '1') return false;
    localStorage.setItem(key, '1');
    return true;
  } catch { return false; }
}

export function SeatHistoryHint({ visible, blocked, opened, begin, snapshot, open }: {
  visible: boolean; blocked: boolean; opened: boolean; begin: BeginSelection; snapshot: RoomSnapshot; open(id: string): void;
}) {
  const [show, setShow] = useState(false);
  useLayoutEffect(() => {
    if (opened) setShow(false);
    else if (visible && !blocked && firstGuestHint('ticktale.guest.seatHistoryHintSeen')) setShow(true);
  }, [visible, blocked, opened]);
  if (!show) return null;
  return <div className="guest-tutorial-hint seat-history-hint" role="group" aria-label="座位信息提示">
    <button type="button" aria-disabled={blocked} onClick={event => {
      if (blocked) return;
      begin({ kind: 'players', title: '选择要查看信息的玩家', count: 1, finishOnPick: true,
        eligible: snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id),
        trigger: event.currentTarget, complete: ([id]) => { if (id) open(id); },
      });
    }}><span>点击座位，可查看和展示<wbr />该玩家的历史信息。</span><ArrowRight size={16} aria-hidden="true" /></button>
    <button type="button" disabled={blocked} aria-label="关闭座位信息提示" onClick={() => setShow(false)}>
      <X size={17} aria-hidden="true" />
    </button>
  </div>;
}

export function StorytellingDemoHint({ ownerId, start, menu }: { ownerId?: string; start(): void; menu: RefObject<HTMLButtonElement | null> }) {
  const [visible, setVisible] = useState(false);
  const hint = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ownerId) {
      let active = true;
      // 跳过 StrictMode 的临时挂载。即使旧版已提示，也要将记录同步给账号。
      void Promise.resolve().then(async () => {
        if (!active) return;
        const result = await http<{ show: boolean }>('/single-player/demo-hint', undefined, 'POST', false);
        if (active && result.show === true && !alreadyShownLocally(ownerId)) setVisible(true);
      }).catch(() => { /* 请求失败时保留菜单入口，不影响开局。 */ });
      return () => { active = false; };
    }
    try {
      if (localStorage.getItem('ticktale.guest.hideTutorial') !== '1'
        && firstGuestHint('ticktale.guest.tutorialHintSeen')) setVisible(true);
    } catch { /* 无法保存时只保留菜单里的教程。 */ }
  }, [ownerId]);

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
  return <div className="guest-tutorial-hint" ref={hint} role="group" aria-label="操作演示提示">
    <span>第一次使用？</span>
    <button type="button" aria-haspopup="dialog" onClick={() => { dismiss(); start(); }}>
      查看操作演示<ArrowRight size={16} aria-hidden="true" />
    </button>
    <button type="button" aria-label="关闭操作演示提示" onClick={dismiss}><X size={17} aria-hidden="true" /></button>
  </div>;
}

export function TutorialButton({ start, mode, ownerId }: { start(): void; mode: TutorialMode; ownerId?: string }) {
  const { t } = useCopy();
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
    <button type="button" aria-label={t('新手教程')} aria-haspopup="dialog" onClick={start}>
      <BookOpen size={16} /><span><span className="guest-tutorial__prefix">新手</span>教程</span>
    </button>
    <button type="button" aria-label="隐藏新手教程入口" onClick={hide}><X size={15} /></button>
  </span>;
}

const storytellingSteps = [
  { scene: 'script', target: '.pick-current', title: '选择剧本',
    tip: '本次演示以《暗流涌动》为例，展示如何用一台手机完成线下说书。',
    detail: '演示过程不会影响实际对局。' },
  { scene: 'deal', target: '.setup-readiness > button', title: '分配角色',
    tip: '这是一场 5 人对局。系统已根据人数随机生成了一套角色配置，说书人也可以在分发前逐席调整。' },
  { scene: 'identity', target: '.game-seat[aria-label^="2号，"]', title: '查看身份',
    tip: '发牌后，点圆桌上的 2 号座位，或点顶栏「展示」再选 2 号。按住按钮给玩家看身份，松手后自动遮屏。' },
  { scene: 'poison', target: '.action-shell__header', title: '夜间行动',
    tip: '系统会根据本局角色自动排列夜间行动顺序，并标明需要唤醒的玩家。',
    detail: <>当前轮到 <strong>5 号投毒者</strong>，他选择了 <strong>1 号</strong> 作为今晚的投毒目标。</> },
  { scene: 'confirm', target: '.action-shell__choice', title: '信息裁决',
    tip: '2 号占卜师选择了 1 号和 4 号。系统计算出的真实结果会以「真」标记，最终告知的信息由说书人决定。' },
  { scene: 'show', target: '.live-hold', title: '展示信息',
    tip: '说书人按住展示按钮时，屏幕上只会显示需要告知 2 号的信息，松手后自动隐藏。' },
  { scene: 'history', target: '.action-deck__tabs-row', title: '回看玩家信息',
    tip: '白天想再看昨晚的结果？点圆桌上的 2 号座位，选择「第1夜」。同一阶段有多条信息时，点上一张或下一张切换。',
    detail: '按住给 2 号看，只展示选中的信息。' },
  { scene: 'nominations', target: '.live-nomination', title: '发起提名',
    tip: '白天讨论结束后，2 号提名了 5 号。画面上方分别显示提名人与被提名人，方便说书人在确认前核对。' },
  { scene: 'vote', target: '.live-vote-list', title: '记录投票',
    tip: '本轮有 3 名玩家举手，对应的座位已经点亮。系统会实时统计票数和处决门槛，也支持撤销误操作。' },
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
  const steps = mode === 'manual' ? manualSteps : storytellingSteps;
  const step = steps[index]!;
  const snapshot = previewSnapshot(step.scene, room);
  const tab = step.scene === 'history' ? 'decisions' : snapshot.phase === 'day' ? 'vote' : snapshot.phase === 'night' || step.scene === 'identity' ? 'decisions' : 'settings';
  return { ...step, mode, index, total: steps.length, snapshot, tab, table: step.scene === 'identity' } as const;
}

type Tour = ReturnType<typeof tutorialStep>;

export function GuestTour({ step, navigate }: { step: Tour; navigate(index?: number): void }) {
  const { t } = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const last = step.index === step.total - 1;
  const manual = step.mode === 'manual';
  const title = manual ? t('新手教程') : t('操作演示');
  const phase = step.snapshot.phase === 'setup' ? t('开局') : step.snapshot.phase === 'night' ? t('首夜') : t('白天');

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
    if (!step.table) panel.scrollTop = 0;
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
  return createPortal(<dialog ref={dialog} className="guest-tour" aria-label={title}
    onCancel={event => { event.preventDefault(); navigate(); }}>
    <div ref={ring} className="guest-tour__ring" aria-hidden="true" />
    <aside ref={card} className="guest-tour__note" aria-label={title}>
      <div className="guest-tour__progress">
        <span><BookOpen size={16} />{phase}演示 · {step.index + 1} / {step.total}</span>
        <button type="button" onClick={() => navigate()}>{manual ? '跳过教程' : '跳过演示'}</button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h2>{step.title}</h2>
        <p>{step.tip}</p>
        {'detail' in step && <p>{step.detail}</p>}
        {step.mode === 'live' && step.scene === 'script' && <p>「切换存档」可以新建或继续对局，进度自动保存到账号。</p>}
      </div>
      <div className="guest-tour__actions">
        {step.index > 0 && <button type="button" onClick={() => navigate(step.index - 1)}><ChevronLeft size={16} />{t('上一步')}</button>}
        <button type="button" ref={next} onClick={() => navigate(last ? undefined : step.index + 1)}>
          {last ? (manual ? '完成教程' : '完成演示') : t('下一步')}{!last && <ChevronRight size={16} />}
        </button>
      </div>
    </aside>
  </dialog>, document.body);
}
