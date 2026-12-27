import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Compass, Drama, Feather, ScrollText, VenetianMask } from 'lucide-react';
import type { RoomEntry, UserProfile } from '../../shared/types';
import type { SinglePlayerMode } from '../single-player/SinglePlayerPage';
import { LobbyNotice, VersionLink } from '../notices/Notices';
import { ClockDial } from './ClockDial';
import { ClockHeading } from './ClockHeading';
import { CLOCK_RIM_EXTENT } from './ClockRingArtwork';
import { useClockCarousel } from './useClockCarousel';
import { playLobbyExit } from './lobbyExit';
import { isWikiPageReady, loadSimulationWorkspace, loadWikiPage } from './preloadPages';
import './clock-lobby.css';
import './lobby-exit.css';

export type ClockLobbyProps = {
  profile: UserProfile | null;
  authForm?: ReactNode;
  publicLobby?: boolean;
  onNavigate: (page: 'identity' | 'wiki' | 'about' | 'scripts') => void;
  activeRoom: RoomEntry | null;
  onResume: () => void;
  onEnterSinglePlayer?: (mode: SinglePlayerMode) => void;
};

// 五张卡片无法整除十二个刻度。每跨过一格，只替换背向指针的那一格。
function dialNumbers(numbers: string, station: number) {
  if (12 % numbers.length === 0) return numbers;
  return Array.from({ length: 12 }, (_, index) => {
    const turn = Math.round((station - index) / 12);
    const slot = (index + turn * 12) % numbers.length;
    return numbers.at(slot);
  }).join('');
}

export function ClockLobby({ profile, authForm, publicLobby, onNavigate, activeRoom, onResume, onEnterSinglePlayer }: ClockLobbyProps) {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const entries = [
    { id: 'custom', dialNumber: onEnterSinglePlayer ? 5 : 4, name: '剧本工坊', english: 'THE SCRIPT WORKSHOP', caption: '把角色写进你的故事', description: '挑选角色与规则，编排一册只属于你的剧本。', detail: '剧本编辑器 / 角色组合', action: '进入工坊', label: '进入剧本工坊，编排与分享剧本', icon: ScrollText, open: () => onNavigate('scripts') },
    ...(onEnterSinglePlayer ? [
      { id: 'storyteller', dialNumber: 1, name: '线下说书', english: 'THE STORYTELLER', caption: '翻开魔典，唤醒小镇', description: '为身边的朋友主持一局。分发角色，跟随夜序，记录提名投票。', detail: '现场主持 / 魔典记录', action: '开始说书', label: '打开线下说书，主持线下对局', icon: Feather, open: () => onEnterSinglePlayer('live-storytelling') },
    ] : []),
    { id: 'play', dialNumber: onEnterSinglePlayer ? 2 : 1, name: '联机对局', english: 'THE ROUND TABLE', caption: '今夜，圆桌为你留座', description: '入席，与真人或 AI 同桌。在对话与投票之间，发掘故事的真相。', detail: '创建房间 / 加入房间', action: '开启故事', label: '联机对局，创建或加入房间', icon: VenetianMask, open: () => onNavigate('identity') },
    ...(onEnterSinglePlayer ? [
      { id: 'simulation', dialNumber: 3, name: '单人模拟', english: 'THE REHEARSAL', caption: '一人分饰整座小镇', description: '切换说书人或玩家视角，推演不同的选择，练习每一次裁决。', detail: '多重视角 / 推演练习', action: '开始模拟', label: '打开单人模拟，切换视角练习裁决', icon: Drama, open: () => onEnterSinglePlayer('manual') },
    ] : []),
    { id: 'wiki', dialNumber: onEnterSinglePlayer ? 4 : 3, name: '钟楼百科', english: 'THE ARCHIVES', caption: '每一种身份，都有迹可循', description: '查阅角色能力与游戏规则，捋清每一条线索。', detail: '角色能力 / 规则百科', action: '翻开百科', label: '打开钟楼百科，查询角色能力与规则', icon: Compass, open: () => onNavigate('wiki') },
  ];
  const navigationOrder = entries.map((_, index) => (index + 1) % entries.length);
  const [geometry, setGeometry] = useState({ x: 1610, y: 370, radius: 850, compact: false });
  const browsing = !!profile || !!publicLobby;
  const { selected, station, select, step } = useClockCarousel(entries.length, root, geometry.compact, browsing, !!profile && !profile.guest);
  const numbers = dialNumbers(entries.map(item => item.dialNumber).join(''), browsing ? station : 0);
  const entry = entries[selected]!;
  const Icon = entry.icon;
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    if (!browsing) { delete element.dataset.contentEntered; return; }
    const arrival = element.querySelector<HTMLElement>('.clock-deck__arrival');
    const finish = (event: AnimationEvent) => {
      if (event.target === arrival && event.animationName === 'clock-cards-arrive') element.dataset.contentEntered = 'true';
    };
    const update = () => element.style.setProperty('--clock-content-play-state', document.hidden ? 'paused' : 'running');
    update();
    document.addEventListener('visibilitychange', update);
    arrival?.addEventListener('animationend', finish);
    return () => { document.removeEventListener('visibilitychange', update); arrival?.removeEventListener('animationend', finish); };
  }, [browsing]);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      // Match the CSS viewport breakpoint, including when a scrollbar narrows the stage.
      const compact = window.innerWidth <= 900;
      // Fit a smaller face below tall forms while keeping the dial at least as wide as the stage.
      const radius = compact ? Math.max(width / 2, Math.min(300, height * 1.25)) : width * .61;
      const x = compact ? width / 2 : width + radius * .256;
      // Keep the pivot below the crop and the upper rim inside it, even on short screens.
      const y = compact ? Math.max(height + 20, radius * CLOCK_RIM_EXTENT + 2) : height * .48;
      setGeometry({ x, y, radius, compact });
    };
    // 进入或退出登录时，转场取图前就需要新的盘面尺寸，不能等 ResizeObserver。
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [browsing]);
  useEffect(() => {
    // 选中卡片时只预加载房间代码，不读取账号存档。
    if (!browsing || (publicLobby && entry.id === 'storyteller')) return;
    const preload = entry.id === 'simulation' || entry.id === 'storyteller' ? loadSimulationWorkspace
      : entry.id === 'wiki' && typeof document.startViewTransition === 'function' ? loadWikiPage : undefined;
    if (!preload) return;
    const warm = () => { void preload().catch(() => { /* The destination has its own loading state. */ }); };
    if (window.innerWidth > 900) { warm(); return; }
    // A swipe may cross several entries. Only warm the one the player settles on.
    const timer = window.setTimeout(warm, 500);
    return () => window.clearTimeout(timer);
  }, [entry.id, browsing, publicLobby]);
  function leave(action: () => void, route?: 'wiki' | 'single-player') {
    const element = stage.current;
    // 直接进入工作区，避免大厅转场遮住下一步操作。
    if (!element || route === 'single-player') { action(); return; }
    const rect = element.getBoundingClientRect();
    const lazyRoutePending = route === 'wiki' ? () => !isWikiPageReady() : undefined;
    playLobbyExit({ x: rect.left + geometry.x, y: rect.top + geometry.y }, action, lazyRoutePending);
  }
  function keyboard(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const direction = ['ArrowDown', 'ArrowRight', 'PageDown'].includes(event.key) ? 1 : ['ArrowUp', 'ArrowLeft', 'PageUp'].includes(event.key) ? -1 : 0;
    if (!direction && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const focused = tabRefs.current.indexOf(event.target as HTMLButtonElement);
    const base = navigationOrder.indexOf(focused < 0 ? selected : focused);
    const nextPosition = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : (base + direction + entries.length) % entries.length;
    const next = navigationOrder[nextPosition]!;
    select(next);
    tabRefs.current[next]?.focus({ preventScroll: true });
  }
  const dialStyle = {
    width: geometry.radius * 2, height: geometry.radius * 2, left: geometry.x - geometry.radius, top: geometry.y - geometry.radius,
    '--clock-turn': `${(geometry.compact ? -1 : 1) * ((station % 12 + 18) % 12 - 6) * 30}deg`,
    '--clock-axis-y': `${geometry.y}px`,
  };
  // Reserve space for the entire carousel, including its clipped side previews.
  const contentWidth = Math.min(900, Math.max(0, geometry.x - geometry.radius * CLOCK_RIM_EXTENT - 28));
  const deckStyle = geometry.compact ? undefined : { '--card-width': `${Math.min(490, contentWidth * .7)}px` } as CSSProperties;
  const focusStyle = { left: geometry.compact ? geometry.x + 24 : geometry.x - geometry.radius * .77, top: geometry.compact ? geometry.y - geometry.radius * .53 : geometry.y + 70 };

  return <main ref={root} className={browsing ? 'clock-lobby' : 'clock-lobby clock-lobby--auth'} data-selected={entry.id}>
    <div className={'clock-lobby__atmosphere' + (browsing ? '' : ' auth-illustration')} aria-hidden="true" />
    {browsing ? <div className="clock-lobby__content" style={geometry.compact ? undefined : { width: contentWidth }}>
      <div className="clock-lobby__welcome">
        <p>{profile && !profile.guest ? `欢迎回来，${profile.displayName}` : '欢迎来到钟楼'}</p>
        <ClockHeading />
        <p className="clock-lobby__intro">找到你的座位。让谎言与真相，在今夜相遇。</p>
        <LobbyNotice />
      </div>

      <section className="clock-deck" style={deckStyle} role="region" aria-roledescription="轮播" aria-label="大厅卡片轮播" data-clock-gesture="cards">
        <div className="clock-deck__arrival">
        <div className="clock-deck__perspective">
          {entries.map((item, index) => {
            const active = selected === index;
            const CardIcon = item.icon;
            return <article key={item.id} data-clock-card={index} className={`clock-story clock-story--${item.id}`} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`} aria-hidden={!active} onClick={() => { if (!active) select(index); }}>
              <div className="clock-story__art" aria-hidden="true">
                {item.id === 'play' ? <img className="clock-story__scene" src="/art/clocktower-poster.webp" alt="" draggable={false} /> : item.id === 'wiki' ? <div className="clock-study">
                  <img className="clock-study__dial" src="/clock-lobby/circle-texture-whole.png" alt="" draggable={false} />
                  <img className="clock-study__back" src="/card-back/1.webp" alt="" draggable={false} />
                  <div className="clock-study__card clock-study__card--raven">
                    <span className="clock-study__index">II</span>
                    <img src="/char-avatar/Ravenkeeper.webp" alt="" draggable={false} />
                    <span className="clock-study__name">守鸦人</span>
                    <span className="clock-study__english">RAVENKEEPER</span>
                  </div>
                  <div className="clock-study__card clock-study__card--oracle">
                    <span className="clock-study__index">I</span>
                    <img src="/char-avatar/Fortuneteller.webp" alt="" draggable={false} />
                    <span className="clock-study__name">占卜师</span>
                    <span className="clock-study__english">FORTUNE TELLER</span>
                  </div>
                </div> : item.id === 'custom' ? <div className="clock-workshop">
                  <div className="clock-workshop__sheet clock-workshop__sheet--back" />
                  <div className="clock-workshop__sheet clock-workshop__sheet--front">
                    <ScrollText className="clock-workshop__seal" size={22} strokeWidth={1.2} />
                    <div className="clock-workshop__roles">
                      <img src="/char-avatar/Fortuneteller.webp" alt="" draggable={false} />
                      <span /><span />
                      <img src="/char-avatar/Ravenkeeper.webp" alt="" draggable={false} />
                      <span /><span />
                    </div>
                  </div>
                  <img className="clock-workshop__box" src="/clock-lobby/custom-script-box.webp" width={256} height={256} alt="" draggable={false} />
                </div> : item.id === 'storyteller' ? <div className="clock-desk">
                  <img className="clock-desk__quill" src="/clock-lobby/quill-and-paper.webp" width={256} height={256} alt="" draggable={false} />
                  <img className="clock-desk__hat" src="/clock-lobby/hat.webp" width={256} height={256} alt="" draggable={false} />
                </div> : item.id === 'simulation' ? <div className="clock-rehearsal">
                  <img className="clock-rehearsal__letter" src="/clock-lobby/mask-and-letter.webp" width={256} height={256} alt="" draggable={false} />
                  <img className="clock-rehearsal__cards clock-rehearsal__cards--a" src="/clock-lobby/cards.webp" width={300} height={300} alt="" draggable={false} />
                  <img className="clock-rehearsal__cards clock-rehearsal__cards--b" src="/clock-lobby/cards.webp" width={300} height={300} alt="" draggable={false} />
                  <img className="clock-rehearsal__cards clock-rehearsal__cards--c" src="/clock-lobby/cards.webp" width={300} height={300} alt="" draggable={false} />
                </div> : null}
              </div>
              <div className="clock-story__top"><CardIcon size={20} strokeWidth={1.2} /><span>{item.english}</span></div>
              <div className="clock-story__copy">
                <span className="clock-story__caption">{item.caption}</span>
                <h2>{item.name}</h2>
                <p>{item.description}</p>
                <div className="clock-story__bottom">
                  <button type="button" tabIndex={active ? 0 : -1} aria-label={item.label} onClick={event => {
                    if (!active) { event.stopPropagation(); select(index); return; }
                    const route = item.id === 'wiki' ? 'wiki' : item.id === 'simulation' || item.id === 'storyteller' ? 'single-player' : undefined;
                    if (item.id === 'play' && activeRoom) item.open();
                    else leave(item.open, route);
                  }}>{item.action}</button>
                  <span>{item.detail}</span>
                </div>
              </div>
            </article>;
          })}
        </div>
        </div>
      </section>

      <nav className="clock-navigation" aria-label="卡片导航">
        <button type="button" className="clock-navigation__arrow" aria-label="上一个入口" onClick={() => step(-1)}><ChevronLeft size={20} /></button>
        <div data-clock-navigation role="tablist" aria-label="选择大厅入口" aria-orientation="horizontal" onKeyDown={keyboard}>
          <span className="clock-navigation__rail" aria-hidden="true"><span className="clock-navigation__indicator" data-clock-indicator /></span>
          {navigationOrder.map(index => <button type="button" key={entries[index]!.id} role="tab" data-clock-index={index} id={`${id}-tab-${index}`} aria-selected={selected === index} aria-controls={`${id}-panel-${index}`} tabIndex={selected === index ? 0 : -1} ref={element => { tabRefs.current[index] = element; }} onClick={() => select(index)}>{entries[index]!.name}</button>)}
        </div>
        <button type="button" className="clock-navigation__arrow" aria-label="下一个入口" onClick={() => step(1)}><ChevronRight size={20} /></button>
      </nav>
      {activeRoom && <aside className="clock-resume"><Clock3 size={18} aria-hidden="true" /><div><strong>你的故事还没有结束</strong><p>{activeRoom.title} · 房间 {activeRoom.id}</p></div><button type="button" onClick={onResume}>返回房间</button></aside>}
    </div> : authForm}

    <div ref={stage} className="clock-stage" data-clock-gesture={browsing ? 'dial' : undefined}>
      <div className="clock-stage__dial" style={dialStyle}><ClockDial vertical={geometry.compact} atZero={!browsing} entryNumbers={numbers} /></div>
      {browsing && <div className="clock-focus" style={focusStyle} aria-hidden="true">
        <Icon size={38} strokeWidth={1} /><span className="clock-focus__english">{entry.english}</span><strong>{entry.name}</strong><span className="clock-focus__caption">{entry.caption}</span>
        <img src="/clock-lobby/divider-right.png" alt="" />
      </div>}
      <p className="clock-stage__signature" aria-hidden="true">CHOOSE YOUR STORY<span>转动此刻，赴约今夜。</span></p>
    </div>
    {browsing && <footer className="clock-lobby__footer"><VersionLink /><button type="button" onClick={() => leave(() => onNavigate('about'))}>关于本站</button></footer>}
    {browsing && <span className="sr-only" role="status" aria-live="polite">当前入口：{entry.name}</span>}
  </main>;
}
