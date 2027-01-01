import { useCopy } from '../../shared/i18n';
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
  const { cards, common, lobby } = useCopy();
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const entries = [
    { id: 'custom', dialNumber: onEnterSinglePlayer ? 5 : 4, ...cards.custom, english: 'THE SCRIPT WORKSHOP', icon: ScrollText, open: () => onNavigate('scripts') },
    ...(onEnterSinglePlayer ? [
      { id: 'storyteller', dialNumber: 1, ...cards.storyteller, english: 'THE STORYTELLER', icon: Feather, open: () => onEnterSinglePlayer('live-storytelling') },
    ] : []),
    { id: 'play', dialNumber: onEnterSinglePlayer ? 2 : 1, ...cards.play, english: 'THE ROUND TABLE', icon: VenetianMask, open: () => onNavigate('identity') },
    ...(onEnterSinglePlayer ? [
      { id: 'simulation', dialNumber: 3, ...cards.simulation, english: 'THE REHEARSAL', icon: Drama, open: () => onEnterSinglePlayer('manual') },
    ] : []),
    { id: 'wiki', dialNumber: onEnterSinglePlayer ? 4 : 3, ...cards.wiki, english: 'THE ARCHIVES', icon: Compass, open: () => onNavigate('wiki') },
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
        <p>{profile && !profile.guest ? lobby.hello(profile.displayName) : lobby.welcome}</p>
        <ClockHeading />
        <p className="clock-lobby__intro">{lobby.intro}</p>
        <LobbyNotice />
      </div>

      <section className="clock-deck" style={deckStyle} role="region" aria-roledescription={lobby.carousel} aria-label={lobby.region} data-clock-gesture="cards">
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
                    <span className="clock-study__name">{lobby.ravenkeeper}</span>
                    <span className="clock-study__english">RAVENKEEPER</span>
                  </div>
                  <div className="clock-study__card clock-study__card--oracle">
                    <span className="clock-study__index">I</span>
                    <img src="/char-avatar/Fortuneteller.webp" alt="" draggable={false} />
                    <span className="clock-study__name">{lobby.fortuneTeller}</span>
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

      <nav className="clock-navigation" aria-label={lobby.navigation}>
        <button type="button" className="clock-navigation__arrow" aria-label={lobby.previous} onClick={() => step(-1)}><ChevronLeft size={20} /></button>
        <div data-clock-navigation role="tablist" aria-label={lobby.tabs} aria-orientation="horizontal" onKeyDown={keyboard}>
          <span className="clock-navigation__rail" aria-hidden="true"><span className="clock-navigation__indicator" data-clock-indicator /></span>
          {navigationOrder.map(index => <button type="button" key={entries[index]!.id} role="tab" data-clock-index={index} id={`${id}-tab-${index}`} aria-selected={selected === index} aria-controls={`${id}-panel-${index}`} tabIndex={selected === index ? 0 : -1} ref={element => { tabRefs.current[index] = element; }} onClick={() => select(index)}>{entries[index]!.name}</button>)}
        </div>
        <button type="button" className="clock-navigation__arrow" aria-label={lobby.next} onClick={() => step(1)}><ChevronRight size={20} /></button>
      </nav>
      {activeRoom && <aside className="clock-resume"><Clock3 size={18} aria-hidden="true" /><div><strong>{common.ongoing}</strong><p>{activeRoom.title} · {common.roomId(activeRoom.id)}</p></div><button type="button" onClick={onResume}>{common.returnToRoom}</button></aside>}
    </div> : authForm}

    <div ref={stage} className="clock-stage" data-clock-gesture={browsing ? 'dial' : undefined}>
      <div className="clock-stage__dial" style={dialStyle}><ClockDial vertical={geometry.compact} atZero={!browsing} entryNumbers={numbers} /></div>
      {browsing && <div className="clock-focus" style={focusStyle} aria-hidden="true">
        <Icon size={38} strokeWidth={1} /><span className="clock-focus__english">{entry.english}</span><strong>{entry.name}</strong><span className="clock-focus__caption">{entry.caption}</span>
        <img src="/clock-lobby/divider-right.svg" alt="" />
      </div>}
      <p className="clock-stage__signature" aria-hidden="true">CHOOSE YOUR STORY<span>{lobby.signature}</span></p>
    </div>
    {browsing && <footer className="clock-lobby__footer"><VersionLink /><button type="button" onClick={() => leave(() => onNavigate('about'))}>{common.about}</button></footer>}
    {browsing && <span className="sr-only" role="status" aria-live="polite">{lobby.selected(entry.name)}</span>}
  </main>;
}
