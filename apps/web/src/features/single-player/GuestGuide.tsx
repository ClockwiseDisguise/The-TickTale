import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronRight, CircleHelp, X } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import { readyToDistribute } from '../game/preparation/SetupFeedback';
import { isStoryteller, type RoomSnapshot } from '../game/model';
import { useLive } from './live-storytelling/context';

const hiddenKey = 'ticktale.guest.hideTutorial';
function isHidden() {
  try { return localStorage.getItem(hiddenKey) === '1'; } catch { return false; }
}

type GuideProps = {
  snapshot: RoomSnapshot;
  running: boolean;
  selecting: boolean;
  start(): void;
  close(): void;
  showSeats(): void;
};

export function GuestGuide(props: GuideProps) {
  const [hidden, setHidden] = useState(isHidden);
  function hide() {
    setHidden(true);
    try { localStorage.setItem(hiddenKey, '1'); } catch { /* 内置浏览器可能禁用存储。 */ }
  }
  return <>
    {!hidden && !props.selecting && <span className="guest-tutorial">
      <button type="button" aria-label="新手教程" onClick={props.start}>
        <BookOpen size={15} /><span><span className="guest-tutorial__prefix">新手</span>教程</span>
      </button>
      <button type="button" aria-label="隐藏新手教程入口" onClick={hide}><X size={15} /></button>
    </span>}
    {props.running && <Tour key={props.snapshot.phase} {...props} />}
  </>;
}

type Step = { target: string; title: string; tip: string; fallback?: string };
const night: Step[] = [
  { target: '.action-deck__tabs-row', fallback: '.night-actions__heading', title: '今晚轮到谁？',
    tip: '按顺序查看夜晚行动。点角色可以翻看对应的行动卡，点「回到当前行动」就能继续主持。' },
  { target: '.decisions-panel .action-shell__header', fallback: '.night-actions__heading', title: '读懂行动卡',
    tip: '先核对角色和座位，再按卡片提示唤醒玩家。想了解角色能力，可以点卡片上的信息图标。' },
  { target: '.decisions-panel .action-shell__choice .selection-choice', fallback: '.decisions-panel .action-shell__choice', title: '代录选择或确认信息',
    tip: '需要玩家选人或选角色时，点选择区到圆桌或剧本中代录。若本步由说书人给出信息，核对后点「确认信息」生成展示卡。' },
  { target: '.decisions-panel .action-shell__footer', fallback: '.action-deck__return:enabled', title: '展示信息，再点下一步',
    tip: '展示卡出现后，可「按住给 X 号看」（松手自动遮屏）或「交由玩家查看」。告知完毕后点「下一步」推进，全部完成后进入白天。' },
];
const day: Step[] = [
  { target: '.voting-heading', title: '小镇醒来了', tip: '先公布昨夜的消息，给大家留出讨论时间。这里可以查看当前阶段。' },
  { target: '.voting-action-controls', fallback: '.voting-heading', title: '从提名到计票',
    tip: '讨论结束后开放提名，依次选提名人和被提名人。投票时按现场举手情况记录，再核对待处决的玩家。' },
];

function setupStep(snapshot: RoomSnapshot, manual: boolean): Step {
  if (snapshot.lifecycle === 'starting') return { target: '.guest-tools', title: '正在分发角色',
    tip: '若有待处理的开局行动，请先退出教程，到「能力决策」中处理。' };
  if (snapshot.rolesDealt) return { target: '.first-night-control > button', title: '请大家闭眼',
    tip: '请先逐一告知玩家身份。大家准备好后，点「进入首夜」，一起看看第一张行动卡。' };
  if (!snapshot.script) return { target: '.pick-quick', title: '选一个故事开场',
    tip: '点选剧本就能继续。第一次说书，推荐《暗流涌动》。想自己搭配角色，也可以点「自定义剧本」。' };
  if (manual) return { target: '.game-seat', title: '按座位预设角色',
    tip: '请点一下高亮的座位，再从剧本中选一个角色。还有空位时会接着安排下一位。' };
  if (readyToDistribute(snapshot)) return { target: '.setup-readiness > button', title: '核对每个人的身份',
    tip: '点「核对并分发角色」查看座位和角色。确认无误再分发，想换角色可以先去圆桌调整。' };
  const hasPresets = isStoryteller(snapshot) && snapshot.secretSeats.some(seat => seat.presetRole);
  return { target: '.setup-seats > .button-row', title: '预设玩家身份',
    tip: snapshot.canRandomize === false ? '当前阵容无法随机分配，请调整人数或退出教程修改剧本。'
      : hasPresets ? '这局已有预设。可以去圆桌调整角色，或退出教程，按提示补全开局选择。'
      : '按玩家人数调整座位，再点「随机预设角色」试试。想亲自安排身份？也可以去圆桌选人。' };
}

function Tour({ snapshot, selecting, start, close, showSeats }: GuideProps) {
  const [index, setIndex] = useState(0);
  const [manual, setManual] = useState(false);
  const steps = snapshot.phase === 'night' ? night : snapshot.phase === 'day' ? day : undefined;
  const { target: selector, title, tip, fallback } = steps ? steps[index]! : setupStep(snapshot, manual);
  const canPreset = snapshot.phase === 'setup' && !!snapshot.script && !snapshot.rolesDealt && snapshot.lifecycle !== 'starting';
  const ring = useRef<HTMLDivElement>(null);
  const mask = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const shielded = !!useLive()?.isShielded();
  const paused = selecting || shielded;

  useLayoutEffect(() => {
    if (paused) return;
    const root = document.querySelector('.game-workspace');
    let target: HTMLElement | null = null;
    const frame = ring.current;
    const note = card.current;
    if (!root || !frame || !note) return;
    function position() {
      if (!target || !frame || !note) return;
      const rect = target.getBoundingClientRect();
      const left = rect.left - 5, top = rect.top - 5;
      const right = rect.right + 5, bottom = rect.bottom + 5;
      // 仅放行高亮区域的操作，避免误点遮罩下的重新开始等按钮。
      if (mask.current) mask.current.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0,
        ${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`;
      Object.assign(frame.style, {
        left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px',
      });
      const width = note.offsetWidth;
      const side = left >= width + 32;
      const below = innerHeight - bottom >= top;
      const space = side ? innerHeight : below ? innerHeight - bottom : top;
      note.style.maxHeight = Math.max(100, space - 30) + 'px';
      const x = side ? left - width - 18 : (left + right - width) / 2;
      const y = side ? (top + bottom - note.offsetHeight) / 2 : below ? bottom + 16 : top - note.offsetHeight - 16;
      note.style.left = Math.max(12, Math.min(innerWidth - 12 - width, x)) + 'px';
      note.style.top = Math.max(12, Math.min(innerHeight - 12 - note.offsetHeight, y)) + 'px';
    }
    // 切换昼夜、翻卡和移动端切换面板时，目标控件会被替换。
    const observer = new ResizeObserver(position);
    function locate() {
      // 行动卡组保留已翻过的卡片，只指向当前显示的那一张。
      const visible = (query: string) => Array.from(root!.querySelectorAll<HTMLElement>(query))
        .find(node => !node.closest('[hidden]') && node.getClientRects().length);
      const next = visible(selector) ?? (fallback ? visible(fallback) : undefined) ?? visible('.night-actions__heading');
      if (next !== target) {
        observer.disconnect();
        target = next ?? null;
        if (target) {
          target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
          observer.observe(target);
          if (note) observer.observe(note);
        }
      }
      position();
    }
    const changes = new MutationObserver(locate);
    changes.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    note.focus({ preventScroll: true });
    locate();
    window.addEventListener('animationend', position, true);
    window.addEventListener('transitionend', position, true);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      changes.disconnect();
      window.removeEventListener('animationend', position, true);
      window.removeEventListener('transitionend', position, true);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [selector, fallback, paused]);

  useLayoutEffect(() => {
    if (paused) return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [close, paused]);

  if (paused) return null;
  return createPortal(<div className="guest-tour">
    <div ref={mask} style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }} />
    <div ref={ring} className="guest-tour__ring" aria-hidden="true" />
    <aside ref={card} className="guest-tour__note" tabIndex={-1} aria-label="新手教程">
      <div className="guest-tour__progress">
        <span><BookOpen size={16} />{steps ? `${snapshot.phase === 'night' ? '夜晚' : '白天'} · ${index + 1} / ${steps.length}` : '开局引导'}</span>
        <button type="button" onClick={close}>跳过教程</button>
      </div>
      <div aria-live="polite"><h2>{title}</h2><p>{tip}</p></div>
      {steps && <div className="guest-tour__actions">
        {index > 0 && <button type="button" onClick={() => setIndex(index - 1)}>上一步</button>}
        {index === steps.length - 1
          ? <button type="button" onClick={close}>完成教程</button>
          : <button type="button" onClick={() => setIndex(index + 1)}>下一步<ChevronRight size={16} /></button>}
      </div>}
      {canPreset && <div className={manual ? 'guest-tour__actions' : 'guest-tour__alternative'}>
        <button type="button" onClick={() => {
          setManual(!manual);
          if (manual) start();
          else showSeats();
        }}>{manual ? '回到设置' : '去圆桌预设'}<ChevronRight size={16} /></button>
      </div>}
    </aside>
  </div>, document.body);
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
