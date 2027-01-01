import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { AccountPage } from '../../app/shell/AccountLobby';
import type { SinglePlayerMode } from '../single-player/SinglePlayerPage';
import { useCopy } from '../../shared/i18n';
import { LanguageSelect } from '../../shared/ui/LanguageSelect';
import { AccountMenu } from '../../app/shell/AppHeader';
import { LobbyNotice, NoticeBell } from '../notices/Notices';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { LobbyLoading } from './LobbyLoading';
import { notify } from '../../shared/ui/useToast';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { useReducedMotion } from '../../shared/motionPreference';
import { INNER_SLOTS, OUTER_SLOTS, resolveEntries, resolveSlots, type Lobby3DEntry, type Lobby3DEntryId } from './entries';
import { EntryGlyph, glyphSvg } from './glyphs';
import { loadIconCanvases } from './iconTextures';
import type { WheelScene } from './scene';
import { createInscription } from './inscription';
import './lobby3d.css';

const ICON_IDS = [...INNER_SLOTS, ...OUTER_SLOTS];
const PUSH_MS = 720;
const SCENE_TIMEOUT_MS = 12_000;
const NO_ICONS = new Map<Lobby3DEntryId, HTMLCanvasElement>();

export interface LobbyPage3DProps {
  profile: UserProfile;
  activeRoom: RoomEntry | null;
  onNavigate(page: AccountPage): void;
  onResume(): void;
  onEnterSimulation?(mode: SinglePlayerMode): void;
  onLogout(): void;
}

export function LobbyPage3D({ profile, activeRoom, onNavigate, onResume, onEnterSimulation, onLogout }: LobbyPage3DProps) {
  const { lobby, sky } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const reducedMotion = useReducedMotion();
  const hasActiveRoom = activeRoom !== null;
  const isAdmin = profile.role === 'admin';
  const canSimulate = onEnterSimulation !== undefined;
  const visibility = useMemo(() => ({ hasActiveRoom, isAdmin, canSimulate }), [hasActiveRoom, isAdmin, canSimulate]);
  const entries = useMemo(() => resolveEntries(visibility, sky), [visibility, sky]);
  const available = useMemo(() => [...entries.inner, ...entries.outer].filter((entry): entry is Lobby3DEntry => entry !== null), [entries]);
  const entryMap = useMemo(() => new Map(available.map(entry => [entry.id, entry])), [available]);
  const entryMapRef = useRef(entryMap);
  useEffect(() => { entryMapRef.current = entryMap; }, [entryMap]);

  const unsupported = typeof WebGL2RenderingContext === 'undefined';
  const [failed, setFailed] = useState(unsupported);
  const [progress, setProgress] = useState(10);
  const [selected, setSelected] = useState<Lobby3DEntry | null>(null);
  const [pushStart, setPushStart] = useState<number | null>(null);
  const entering = pushStart !== null;
  const [origin, setOrigin] = useState<{ x: number; y: number }>();
  const [hovered, setHovered] = useState<Lobby3DEntryId | null>(null);
  const sceneRef = useRef<WheelScene | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const inscriptionRef = useRef<HTMLCanvasElement>(null);
  const drawInscription = useRef<ReturnType<typeof createInscription>>(undefined);
  const ctaRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const openedRef = useRef<Lobby3DEntryId | null>(null);
  const currentButton = useRef<HTMLButtonElement>(null);

  const openEntry = useCallback((entry: Lobby3DEntry) => {
    if (openedRef.current) return;
    openedRef.current = entry.id;
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement ? active : null;
    setHovered(null);
    setSelected(entry);
    setOrigin(sceneRef.current?.activate(entry.id));
  }, []);

  const openRef = useRef(openEntry);
  useEffect(() => { openRef.current = openEntry; }, [openEntry]);

  useEffect(() => {
    if (failed) notify(unsupported ? lobby.skyFallback : lobby.skyError, 'info');
  }, [failed, unsupported]);

  // 换语言只重绘题字，保留转盘、纹理和当前镜头。
  useEffect(() => {
    drawInscription.current = inscriptionRef.current && !reducedMotion
      ? createInscription(inscriptionRef.current, lobby.skyInscription) : undefined;
  }, [lobby.skyInscription, compact, reducedMotion, failed]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || failed) return;
    setProgress(10);
    const controller = new AbortController();
    const { signal } = controller;
    function onError() {
      if (signal.aborted) return;
      controller.abort();
      window.clearTimeout(timeout);
      setFailed(true);
    }
    const timeout = window.setTimeout(onError, SCENE_TIMEOUT_MS);
    let scene: WheelScene | undefined;
    // 入口列表先可用。渲染器与图标并行准备，共用超时和卸载边界。
    // 页面占 10%，场景模块和图标各占 20%，剩余进度由纹理加载驱动。
    function prepared<T>(value: T) {
      if (!signal.aborted && !compact) setProgress(current => current + 20);
      return value;
    }
    void Promise.all([
      import('./scene').then(prepared),
      compact ? NO_ICONS : loadIconCanvases(ICON_IDS, signal).then(prepared),
    ]).then(([{ createWheelScene }, sceneIcons]) => {
      if (signal.aborted) return;
      const slots = resolveSlots(visibility);
      if (!compact && [...slots.inner, ...slots.outer].some(id => id && !sceneIcons.has(id))) return onError();
      scene = createWheelScene(host, {
        entries: slots,
        icons: sceneIcons,
        drawInscription: (elapsed, inDetail) => drawInscription.current?.(elapsed, inDetail),
        compact,
        reducedMotion,
        onError,
        onProgress(loaded, total) {
          if (!signal.aborted && !compact) setProgress(Math.min(99, 50 + Math.floor(50 * loaded / total)));
        },
        onReady() {
          if (signal.aborted) return;
          window.clearTimeout(timeout);
          setProgress(100);
        },
        onHover: setHovered,
        onPick: id => {
          const entry = entryMapRef.current.get(id);
          if (entry) openRef.current(entry);
        },
      });
      sceneRef.current = scene;
      if (openedRef.current) scene.activate(openedRef.current);
    }).catch(onError);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      if (sceneRef.current === scene) sceneRef.current = null;
      scene?.destroy();
    };
  }, [visibility, compact, reducedMotion, failed]);

  const closeDialog = useCallback(() => {
    if (!openedRef.current) return;
    openedRef.current = null;
    setPushStart(null);
    setSelected(null);
    sceneRef.current?.reset();
    const target = returnFocus.current;
    returnFocus.current = null;
    // The entry list is still inert until this update commits; defer focus past it.
    if (target) window.setTimeout(() => { if (document.contains(target)) target.focus(); }, 0);
  }, []);

  const index = available.findIndex(entry => entry.id === selected?.id);
  const adjacent = useCallback((delta: number) =>
    available[(index + delta + available.length) % available.length]!, [available, index]);

  useEffect(() => {
    if (selected && index < 0) closeDialog();
  }, [selected, index, closeDialog]);

  useEffect(() => {
    if (!selected || entering) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDialog();
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') setSelected(adjacent(-1));
      else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') setSelected(adjacent(1));
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selected, entering, closeDialog, adjacent]);

  useEffect(() => {
    if (!selected || index < 0) return;
    openedRef.current = selected.id;
    currentButton.current?.scrollIntoView?.({ block: 'nearest' });
    ctaRef.current?.focus({ preventScroll: true });
  }, [selected, index]);

  const run = useCallback((entry: Lobby3DEntry) => {
    closeDialog();
    switch (entry.id) {
      case 'play': onNavigate('identity'); break;
      case 'storyteller': onEnterSimulation?.('live-storytelling'); break;
      case 'simulation': onEnterSimulation?.('manual'); break;
      case 'wiki': onNavigate('wiki'); break;
      case 'resume': onResume(); break;
      case 'friends': onNavigate('friends'); break;
      case 'profile': onNavigate('profile'); break;
      case 'scripts': onNavigate('scripts'); break;
      case 'settings': onNavigate('settings'); break;
      case 'admin': onNavigate('admin'); break;
      case 'about': onNavigate('about'); break;
      case 'classic': onNavigate('lobby-2d'); break;
    }
  }, [closeDialog, onNavigate, onEnterSimulation, onResume]);

  function enter(entry: Lobby3DEntry) {
    if (entering) return;
    if (reducedMotion || failed) return run(entry);
    const start = performance.now();
    sceneRef.current?.pushThrough(start, PUSH_MS);
    setPushStart(start);
  }

  useEffect(() => {
    if (pushStart === null || !selected || index < 0) return;
    const remaining = reducedMotion ? 0 : pushStart + PUSH_MS - performance.now();
    const timer = window.setTimeout(() => run(selected), remaining);
    return () => window.clearTimeout(timer);
  }, [pushStart, selected, index, reducedMotion, run]);

  const pageClass = ['lobby3d-page', compact ? 'is-compact' : '', failed ? 'is-fallback' : '', entering ? 'is-entering' : ''].filter(Boolean).join(' ');

  return <main className={pageClass} inert={entering} style={{ '--push-duration': PUSH_MS + 'ms' } as CSSProperties}>
    <div className="lobby3d-stage" ref={hostRef} aria-hidden="true" />
    <div className="lobby3d-stars" aria-hidden="true" />
    {!compact && !failed && <>
      <div className="lobby3d-stars lobby3d-stars--far" aria-hidden="true" />
      <div className={`lobby3d-inscription${reducedMotion ? ' is-written' : ''}`} inert={!!selected}>
        <canvas key={lobby.skyInscription} ref={inscriptionRef} width="480" height="144" aria-hidden="true" />
        <span>{lobby.skyInscription}</span>
        <button type="button" onClick={() => openEntry(entryMap.get('play')!)}>{sky.play.title}</button>
      </div>
      {!selected && !hovered && <div className="lobby3d-phases" aria-hidden="true">✦　✧　◐　✧　✦</div>}
    </>}
    <header className="lobby3d-topbar">
      <div className="lobby3d-logo"><img src="/compact/icon.webp" width="28" height="28" alt="" /><span>The TickTale</span></div>
      <LanguageSelect />
      <NoticeBell />
      <AccountMenu profile={profile} compact={compact} onProfile={() => onNavigate('profile')} onFeedback={() => onNavigate('feedback')} onFriends={() => onNavigate('friends')} onSettings={() => onNavigate('settings')} onAdmin={isAdmin ? () => onNavigate('admin') : undefined} onLogout={onLogout} />
    </header>

    {!selected && <LobbyNotice />}
    <nav className="lobby3d-entrynav" aria-label={lobby.skyLabel} hidden={!!selected} inert={selected !== null}>
      <p className="lobby3d-entrynav__title">{lobby.skyLabel}</p>
      <ul>
        {available.map(entry => <li key={entry.id} className={`lobby3d-entrynav__item lobby3d-entrynav__item--${entry.ring}`}>
          <button type="button" onClick={() => openEntry(entry)} onFocus={() => setHovered(entry.id)} onBlur={() => setHovered(null)}>
            <EntryGlyph id={entry.id} size={20} />
            <span>{entry.title}</span>
          </button>
        </li>)}
      </ul>
    </nav>

    {!failed && <div className={`lobby3d-hover${hovered ? ' is-visible' : ''}`} aria-hidden="true">{hovered ? sky[hovered].title : ''}</div>}

    {!compact && !failed && <LobbyLoading progress={progress} />}

    {selected && <section className="lobby3d-detail" role="dialog" aria-modal="false" aria-labelledby="lobby3d-detail-title"
      style={{ '--start-x': (origin?.x ?? 0) + 'vw', '--start-y': (origin?.y ?? 0) + 'vh' } as CSSProperties}>
      <button type="button" className="lobby3d-detail__close" aria-label={lobby.skyClose} onClick={closeDialog}>
        <img src="/lobby3d/back.png" width="32" height="32" alt="" />{lobby.skyBack}
      </button>
      <div className="lobby3d-seal" aria-hidden="true">
        <div className="lobby3d-seal__orbit" />
        <div key={selected.id} className="lobby3d-seal__light"><div className="lobby3d-seal__mark" style={emblemStyle(selected.id)} /></div>
      </div>
      <div className="lobby3d-caption">
        <div key={selected.id} aria-live="polite">
          <h2 id="lobby3d-detail-title">{sky[selected.id].title}</h2>
          <p>{sky[selected.id].description}</p>
        </div>
        <button type="button" ref={ctaRef} className="lobby3d-detail__cta" onClick={() => enter(selected)}>{sky[selected.id].cta}</button>
      </div>
      <nav className="lobby3d-rail" aria-label={lobby.skySwitch}>
        <button type="button" aria-label={lobby.skyPrev} onClick={() => setSelected(adjacent(-1))}><ChevronUp /></button>
        <div>
          {available.map(entry => <button type="button" key={entry.id} aria-current={entry.id === selected.id}
            ref={entry.id === selected.id ? currentButton : undefined}
            onClick={() => setSelected(entry)}>{entry.title}</button>)}
        </div>
        <button type="button" aria-label={lobby.skyNext} onClick={() => setSelected(adjacent(1))}><ChevronDown /></button>
      </nav>
      <nav className="lobby3d-dock" aria-label={lobby.skyAdjacent}>
        {[-2, -1, 0, 1, 2].map(offset => {
          const entry = adjacent(offset);
          return <button type="button" key={entry.id} title={entry.title} aria-label={entry.title}
            aria-current={offset === 0} onClick={() => setSelected(entry)}>
            <span style={emblemStyle(entry.id)} />
          </button>;
        })}
      </nav>
    </section>}
  </main>;
}

function emblemStyle(id: Lobby3DEntryId): CSSProperties {
  return { mask: 'url("data:image/svg+xml,' + encodeURIComponent(glyphSvg(id)) + '") center / contain no-repeat' };
}
