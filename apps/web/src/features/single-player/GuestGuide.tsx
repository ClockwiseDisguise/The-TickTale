import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronRight, CircleHelp, X } from 'lucide-react';
import { Modal } from '../../shared/ui/Modal';
import type { RoomSnapshot } from '../game/model';
import { useLive } from './live-storytelling/context';

const hiddenKey = 'ticktale.guest.hideTutorial';
function isHidden() {
  try { return localStorage.getItem(hiddenKey) === '1'; } catch { return false; }
}

export function GuestGuide({ snapshot, openSettings }: { snapshot: RoomSnapshot; openSettings(): void }) {
  const [hidden, setHidden] = useState(isHidden);
  const [running, setRunning] = useState(false);
  function hide() {
    setHidden(true);
    try { localStorage.setItem(hiddenKey, '1'); } catch { /* 内置浏览器可能禁用存储。 */ }
  }
  if (hidden) return null;
  return <>
    <span className="guest-tutorial">
      <button type="button" aria-label="新手教程" onClick={() => { openSettings(); setRunning(true); }}>
        <BookOpen size={15} /><span><span className="guest-tutorial__prefix">新手</span>教程</span>
      </button>
      <button type="button" aria-label="隐藏新手教程入口" onClick={hide}><X size={15} /></button>
    </span>
    {running && <Tour snapshot={snapshot} close={() => setRunning(false)} />}
  </>;
}

function stepsFor({ script, canRandomize }: RoomSnapshot): [selector: string, title: string, tip: string][] {
  return [
    ['.script-choices', '选一个故事开场', '第一次说书，推荐试试《暗流涌动》。点一下剧本就能选中，也可以先看完教程。'],
    ['.guest-compose', '搭配自己的剧本', '想让哪些角色在小镇相遇？点这里就能增减角色、给剧本取名。想用原剧本，请点「下一步」。'],
    ['.guest-seats', '今晚有几位玩家？', '用加减号调整座位，也可以直接输入人数。说书人不用占座。'],
    ['.guest-seats + button', '为每位玩家安排身份', !script
      ? '选好剧本后，就可以在这里随机安排角色。想试试的话，请返回第一步选个剧本。'
      : canRandomize === false ? '当前阵容还不能随机分配。请试着调整人数，或在剧本里补充角色。'
      : '点这里试试随机分配。想换个角色，稍后可以在圆桌上点选座位，单独调整。'],
    script
      ? ['.setup-readiness > button', '准备迎接首夜', '按页面提示补全开局选择，再核对每个座位的角色。确认分发后，就可以带领小镇进入首夜了。']
      : ['.guest-tools > button:first-child', '守好小镇的秘密', '暂时离开时，点这里就能遮住魔典。现在，请选一个喜欢的剧本，开始你的第一局吧。'],
  ];
}

function Tour({ snapshot, close }: { snapshot: RoomSnapshot; close(): void }) {
  const [index, setIndex] = useState(0);
  const steps = stepsFor(snapshot);
  const [selector, title, tip] = steps[index]!;
  const ring = useRef<HTMLDivElement>(null);
  const mask = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const shielded = !!useLive()?.isShielded();
  const last = index === steps.length - 1;

  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>('.settings-panel ' + selector);
    const frame = ring.current;
    const note = card.current;
    if (!target || !frame || !note) return;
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
    target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    note.focus({ preventScroll: true });
    position();
    const observer = new ResizeObserver(position);
    observer.observe(target);
    observer.observe(note);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [selector, shielded]);

  useLayoutEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [close]);

  if (shielded) return null;
  return createPortal(<div className="guest-tour">
    <div ref={mask} style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }} />
    <div ref={ring} className="guest-tour__ring" aria-hidden="true" />
    <aside ref={card} className="guest-tour__note" tabIndex={-1} aria-label="新手教程">
      <div className="guest-tour__progress">
        <span><BookOpen size={16} />{index + 1} / {steps.length}</span>
        <button type="button" onClick={close}>跳过教程</button>
      </div>
      <div aria-live="polite"><h2>{title}</h2><p>{tip}</p></div>
      <div className="guest-tour__actions">
        {index > 0 && <button type="button" onClick={() => setIndex(index - 1)}>上一步</button>}
        <button type="button" onClick={last ? close : () => setIndex(index + 1)}>
          {last ? '完成教程' : '下一步'}<ChevronRight size={16} />
        </button>
      </div>
    </aside>
  </div>, document.body);
}

export function GuestHelp({ snapshot }: { snapshot: RoomSnapshot }) {
  const [view, setView] = useState<'help' | 'tour'>();
  const preparing = snapshot.phase === 'setup' && !snapshot.rolesDealt;
  return <>
    <button type="button" onClick={() => setView('help')}><CircleHelp size={16} />体验说明</button>
    {view === 'tour' && preparing && <Tour snapshot={snapshot} close={() => setView(undefined)} />}
    {view === 'help' && <Modal title="游客体验说明" onClose={() => setView(undefined)}
      footer={preparing && <button type="button" className="button button--primary" onClick={() => setView('tour')}>查看新手教程</button>}>
      <div className="game-stack">
        <p>一台设备就能主持整桌游戏。请保持联网，其他玩家不用登录。</p>
        <p>您可以选择现有剧本，也可以自己搭配角色。自定义剧本会随本局一起保留。</p>
        <p>在同一浏览器刷新即可继续。离开 1 小时、结束体验或服务重启后，临时对局会清除。</p>
        <p>想长期保留进度，欢迎登录后在「说书助手」里新建对局。</p>
      </div>
    </Modal>}
  </>;
}
