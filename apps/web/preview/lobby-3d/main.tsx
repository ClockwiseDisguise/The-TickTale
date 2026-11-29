import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  Check,
  ChevronRight,
  Copy,
  DoorOpen,
  Feather,
  Moon,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { ENTRIES, TEAM_LABEL, WIKI_ROLES, type LobbyEntry } from './entries';
import { createLobbyScene, type EntryAnchor, type LobbyCorner, type LobbyEntryId, type LobbyScene } from './scene';
import '../../src/styles/base.css';
import '../../src/styles/fonts.css';
import '../../src/styles/fonts-text-400.css';
import '../../src/styles/fonts-text-500.css';
import './lobby-3d.css';

const LABEL_OFFSET_X = 74;
const LABEL_OFFSET_Y = 66;

const CORNER_OPPOSITE: Record<LobbyCorner, LobbyCorner> = { tl: 'br', tr: 'bl', bl: 'tr', br: 'tl' };

interface ChipBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function chipPoint(x: number, y: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dx = x - vw / 2;
  const dy = y - vh / 2;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: Math.min(Math.max(x + (dx / length) * LABEL_OFFSET_X, 118), vw - 118),
    y: Math.min(Math.max(y + (dy / length) * LABEL_OFFSET_Y, 92), vh - 96),
  };
}

const FRIENDS = [
  { name: '鸦见', detail: '大厅 · 刚刚点亮', tone: 'online' as const, room: null },
  { name: '白露', detail: '对局中 · 房间 419028', tone: 'playing' as const, room: '419028' },
  { name: '珀西', detail: '离线 · 上次在昨夜', tone: 'offline' as const, room: null },
];

function Lobby3DPreview() {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<LobbyScene | null>(null);
  const anchorRefs = useRef(new Map<LobbyEntryId, HTMLDivElement>());
  const mobileRef = useRef(window.matchMedia('(max-width: 820px)').matches);
  const openRef = useRef<(id: LobbyEntryId) => void>(() => {});
  const activeRef = useRef<LobbyEntryId | null>(null);
  const leavingRef = useRef(false);
  const exitTimer = useRef(0);
  const [isMobile, setIsMobile] = useState(mobileRef.current);
  const [hover, setHover] = useState<LobbyEntryId | null>(null);
  const [active, setActive] = useState<LobbyEntryId | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [chipBox, setChipBox] = useState<ChipBox | null>(null);

  function openEntry(id: LobbyEntryId) {
    if (activeRef.current) return;
    activeRef.current = id;
    setActive(id);
    sceneRef.current?.setActive(id);
    sceneRef.current?.setMode('2d');

    const element = anchorRefs.current.get(id);
    const settled = sceneRef.current?.settledScreen(id);
    if (element && settled && !mobileRef.current) {
      const point = chipPoint(settled.x, settled.y);
      setChipBox({ x: point.x, y: point.y, w: element.offsetWidth, h: element.offsetHeight });
    } else {
      setChipBox(null);
    }
  }
  openRef.current = openEntry;

  function closeEntry() {
    const id = activeRef.current;
    if (!id || leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    sceneRef.current?.setMode('3d');
    sceneRef.current?.setCorner(null);

    window.clearTimeout(exitTimer.current);
    exitTimer.current = window.setTimeout(() => {
      activeRef.current = null;
      leavingRef.current = false;
      setActive(null);
      setLeaving(false);
      setChipBox(null);
      setHover(null);
      sceneRef.current?.setHover(null);
      sceneRef.current?.setActive(null);
    }, 560);
  }

  useEffect(() => () => window.clearTimeout(exitTimer.current), []);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;
    function paintAnchors(anchors: EntryAnchor[]) {
      if (mobileRef.current) return;
      for (const anchor of anchors) {
        const element = anchorRefs.current.get(anchor.id);
        if (!element) continue;
        const point = chipPoint(anchor.x, anchor.y);
        element.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) scale(${anchor.scale}) translate(-50%, -50%)`;
        element.style.opacity = String(anchor.near);
      }
    }
    const scene = createLobbyScene(container, {
      slots: ENTRIES.map(entry => ({ id: entry.id, angle: entry.angle })),
      onPick: id => openRef.current(id),
      onHover: id => setHover(id),
      onFrame: paintAnchors,
    });
    sceneRef.current = scene;
    return () => {
      sceneRef.current = null;
      scene.destroy();
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 820px)');
    const update = () => {
      mobileRef.current = media.matches;
      setIsMobile(media.matches);
      if (media.matches) {
        anchorRefs.current.forEach(element => {
          element.style.transform = '';
          element.style.opacity = '';
        });
      }
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeEntry();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  const activeEntry = ENTRIES.find(entry => entry.id === active) ?? null;

  return (
    <div className={`l3d-root ${active ? 'is-2d' : ''}`}>
      <div className="l3d-sky" aria-hidden="true">
        <span className="l3d-nebula l3d-nebula--gold" />
        <span className="l3d-nebula l3d-nebula--blue" />
      </div>
      <div className="l3d-stage" ref={stageRef} aria-hidden="true" />
      <div className="l3d-vignette" aria-hidden="true" />

      <header className="l3d-header">
        <div className="l3d-brand">
          <span className="l3d-brand__seal"><Moon size={18} strokeWidth={1.3} /></span>
          <span className="l3d-brand__word">The TickTale</span>
          <span className="l3d-brand__sub">午夜大厅 · 星环</span>
        </div>
        <div className="l3d-profile">
          <span className="l3d-profile__presence" />
          <span className="l3d-profile__name">旅人</span>
          <span className="l3d-avatar">旅</span>
        </div>
      </header>

      <div className={`l3d-entries ${isMobile ? 'is-mobile' : ''}`} inert={active !== null}>
        {ENTRIES.map(entry => {
          const Icon = entry.icon;
          return (
            <div
              className={`l3d-anchor ${active === entry.id && !isMobile ? 'is-focus' : ''}`}
              key={entry.id}
              ref={element => {
                if (element) anchorRefs.current.set(entry.id, element);
                else anchorRefs.current.delete(entry.id);
              }}
            >
              <button
                type="button"
                className={`l3d-chip ${hover === entry.id ? 'is-hover' : ''}`}
                aria-label={`${entry.title}，${entry.caption}`}
                onClick={() => openEntry(entry.id)}
                onMouseEnter={() => {
                  setHover(entry.id);
                  sceneRef.current?.setHover(entry.id);
                }}
                onMouseLeave={() => {
                  setHover(current => (current === entry.id ? null : current));
                  sceneRef.current?.setHover(null);
                }}
              >
                <span className="l3d-chip__icon"><Icon size={19} strokeWidth={1.5} /></span>
                <span className="l3d-chip__text">
                  <strong>{entry.title}</strong>
                  <small>{entry.caption}</small>
                </span>
              </button>
            </div>
          );
        })}
      </div>

      <div className="l3d-hint" aria-hidden="true">
        <span className="l3d-hint__pulse" />
        移动目光环视星环 · 点击印记进入
      </div>
      <span className="l3d-version">DEMO · 星环大厅</span>

      {activeEntry && (
        <DetailPanel
          entry={activeEntry}
          chip={chipBox}
          leaving={leaving}
          onClose={closeEntry}
          onFocusCorner={corner => sceneRef.current?.setCorner(corner)}
        />
      )}
    </div>
  );
}

function DetailPanel({
  entry,
  chip,
  leaving,
  onClose,
  onFocusCorner,
}: {
  entry: LobbyEntry;
  chip: ChipBox | null;
  leaving: boolean;
  onClose(): void;
  onFocusCorner(corner: LobbyCorner): void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [placement, setPlacement] = useState<LobbyCorner>('tl');
  const Icon = entry.icon;

  useLayoutEffect(() => {
    const element = panelRef.current;
    if (!element || !chip || window.matchMedia('(max-width: 820px)').matches) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 30;
    const gap = 14;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const spots: Record<LobbyCorner, { left: number; top: number }> = {
      tl: { left: margin, top: margin },
      tr: { left: vw - margin - width, top: margin },
      bl: { left: margin, top: vh - margin - height },
      br: { left: vw - margin - width, top: vh - margin - height },
    };
    const chipRect = {
      left: chip.x - chip.w / 2 - gap,
      right: chip.x + chip.w / 2 + gap,
      top: chip.y - chip.h / 2 - gap,
      bottom: chip.y + chip.h / 2 + gap,
    };
    const blocked = (corner: LobbyCorner) => {
      const spot = spots[corner];
      return (
        spot.left < chipRect.right &&
        spot.left + width > chipRect.left &&
        spot.top < chipRect.bottom &&
        spot.top + height > chipRect.top
      );
    };
    const distance = (corner: LobbyCorner) =>
      Math.hypot(spots[corner].left + width / 2 - chip.x, spots[corner].top + height / 2 - chip.y);
    const free = (['tl', 'tr', 'bl', 'br'] as LobbyCorner[])
      .sort((a, b) => distance(a) - distance(b))
      .find(corner => !blocked(corner));
    if (free) {
      setPlacement(free);
      return;
    }
    const nearest: LobbyCorner = chip.y < vh / 2 ? (chip.x < vw / 2 ? 'tl' : 'tr') : chip.x < vw / 2 ? 'bl' : 'br';
    onFocusCorner(nearest);
    setPlacement(CORNER_OPPOSITE[nearest]);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => closeRef.current?.focus({ preventScroll: true }), 360);
    return () => window.clearTimeout(timer);
  }, []);

  let body: ReactNode;
  if (entry.id === 'play') body = <PlayDetail />;
  else if (entry.id === 'simulation') body = <SimulationDetail />;
  else if (entry.id === 'wiki') body = <WikiDetail />;
  else body = <FriendsDetail />;

  return (
    <div className={`l3d-detail ${leaving ? 'is-leaving' : ''}`}>
      <button
        ref={closeRef}
        type="button"
        className={`l3d-close ${placement === 'tr' || placement === 'br' ? 'l3d-close--left' : ''}`}
        onClick={onClose}
        aria-label="回到星环"
      >
        <X size={18} />
      </button>
      <section
        ref={panelRef}
        className={`l3d-panel l3d-panel--${placement}`}
        role="dialog"
        aria-modal="true"
        aria-label={entry.title}
      >
        <span className="l3d-panel__watermark" aria-hidden="true"><Icon size={236} strokeWidth={0.45} /></span>
        <header className="l3d-panel__head">
          <span className="l3d-eyebrow">{entry.eyebrow}</span>
          <h2 className="l3d-panel__title">{entry.title}</h2>
          <p className="l3d-panel__lead">{entry.lead}</p>
        </header>
        <div className="l3d-panel__body">{body}</div>
        <footer className="l3d-panel__foot">
          <button type="button" className="button button--ghost" onClick={onClose}>
            <ArrowLeft size={16} />回到星环
          </button>
          <span className="l3d-panel__meta">演示界面 · 数据仅为示例</span>
        </footer>
      </section>
    </div>
  );
}

function PlayDetail() {
  const [note, setNote] = useState('');
  return (
    <>
      <div className="l3d-options">
        <button type="button" className="l3d-option" onClick={() => setNote('演示：将进入「创建房间」流程，由你执掌魔典。')}>
          <span className="l3d-option__icon"><BookOpenText size={21} strokeWidth={1.4} /></span>
          <span className="l3d-option__text">
            <strong>创建房间</strong>
            <small>自己司掌说书，或交给 AI 说书人</small>
          </span>
          <ArrowRight size={18} />
        </button>
        <button type="button" className="l3d-option" onClick={() => setNote('演示：将进入「加入房间」流程，输入房号与密钥。')}>
          <span className="l3d-option__icon"><DoorOpen size={21} strokeWidth={1.4} /></span>
          <span className="l3d-option__text">
            <strong>加入房间</strong>
            <small>凭六位房号与密钥，找到你的座位</small>
          </span>
          <ArrowRight size={18} />
        </button>
      </div>
      <div className="l3d-resume">
        <span className="l3d-resume__dot" />
        <span className="l3d-option__text">
          <strong>未结束的对局</strong>
          <small>鸦影镇 · 房间 419028 · 7 号座位</small>
        </span>
        <button type="button" className="button button--secondary button--small" onClick={() => setNote('演示：将返回未结束的对局。')}>
          返回
        </button>
      </div>
      <p className="l3d-note" role="status">{note || '选择一种方式入席，钟楼会为你留灯。'}</p>
    </>
  );
}

function SimulationDetail() {
  const [note, setNote] = useState('');
  return (
    <>
      <div className="l3d-options">
        <button type="button" className="l3d-option" onClick={() => setNote('演示：将进入「自由模拟」，按自己的节奏推演。')}>
          <span className="l3d-option__icon"><Sparkles size={21} strokeWidth={1.4} /></span>
          <span className="l3d-option__text">
            <strong>自由模拟</strong>
            <small>不设说书人，自己推演每一夜</small>
          </span>
          <ArrowRight size={18} />
        </button>
        <button type="button" className="l3d-option" onClick={() => setNote('演示：将进入「AI 说书」，由 AI 主持夜晚与白天。')}>
          <span className="l3d-option__icon"><Feather size={21} strokeWidth={1.4} /></span>
          <span className="l3d-option__text">
            <strong>AI 说书</strong>
            <small>交出主持权，只负责推理与抉择</small>
          </span>
          <ArrowRight size={18} />
        </button>
      </div>
      <div className="l3d-resume">
        <span className="l3d-resume__dot" />
        <span className="l3d-option__text">
          <strong>上一场拟想</strong>
          <small>血染钟楼 · 十二人局 · 已进行到第三天</small>
        </span>
        <button type="button" className="button button--secondary button--small" onClick={() => setNote('演示：将恢复上一场拟想对决。')}>
          继续
        </button>
      </div>
      <p className="l3d-note" role="status">{note || '一个人，也可以演完一整场故事。'}</p>
    </>
  );
}

function WikiDetail() {
  const [query, setQuery] = useState('');
  const keyword = query.trim();
  const roles = keyword
    ? WIKI_ROLES.filter(role => role.name.includes(keyword) || role.ability.includes(keyword))
    : WIKI_ROLES;
  return (
    <>
      <label className="l3d-search">
        <Search size={17} />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索角色名或能力关键词" />
        <span className="l3d-search__count">{roles.length}/{WIKI_ROLES.length}</span>
      </label>
      <div className="l3d-roles">
        {roles.map(role => (
          <article className="l3d-role" key={role.name}>
            <span className={`l3d-role__seal l3d-role__seal--${role.team}`}>{role.name.slice(0, 1)}</span>
            <div className="l3d-option__text">
              <strong>
                {role.name}
                <em className={`l3d-team l3d-team--${role.team}`}>{TEAM_LABEL[role.team]}</em>
              </strong>
              <small>{role.ability}</small>
            </div>
          </article>
        ))}
        {!roles.length && <p className="l3d-empty">没有找到匹配的角色，试试别的关键词。</p>}
      </div>
      <p className="l3d-note">演示仅收录 {WIKI_ROLES.length} 个角色，完整百科共有 72 个。</p>
    </>
  );
}

function FriendsDetail() {
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const [invited, setInvited] = useState<string[]>([]);

  async function copyInvite() {
    const text = 'https://ticktale.online/#join?code=419028';
    let copiedNow = false;
    try {
      await navigator.clipboard.writeText(text);
      copiedNow = true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(area);
      area.select();
      try {
        copiedNow = document.execCommand('copy');
      } catch {
        copiedNow = false;
      }
      area.remove();
    }
    if (!copiedNow) {
      setNote('演示：当前浏览器拒绝了剪贴板访问。');
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <>
      <ul className="l3d-friends">
        {FRIENDS.map(friend => (
          <li className="l3d-friend" key={friend.name}>
            <span className={`l3d-friend__avatar l3d-friend__avatar--${friend.tone}`}>{friend.name.slice(0, 1)}</span>
            <span className="l3d-option__text">
              <strong>{friend.name}</strong>
              <small>{friend.detail}</small>
            </span>
            {friend.tone === 'online' && (
              <button
                type="button"
                className="button button--secondary button--small"
                disabled={invited.includes(friend.name)}
                onClick={() => {
                  setInvited(names => [...names, friend.name]);
                  setNote(`演示：已向 ${friend.name} 发出邀请。`);
                }}
              >
                {invited.includes(friend.name) ? '已邀请' : '邀请'}
              </button>
            )}
            {friend.tone === 'playing' && (
              <button type="button" className="button button--secondary button--small" onClick={() => setNote(`演示：将加入房间 ${friend.room}。`)}>
                加入<ChevronRight size={14} />
              </button>
            )}
            {friend.tone === 'offline' && (
              <span className="l3d-friend__offline">离线</span>
            )}
          </li>
        ))}
      </ul>
      <div className="l3d-invite">
        <span>邀请链接</span>
        <code>ticktale.online/#join?code=419028</code>
        <button type="button" className="button button--secondary button--small" onClick={() => void copyInvite()}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <p className="l3d-note" role="status">{note || '好友与房间信息均为演示数据。'}</p>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(<Lobby3DPreview />);
