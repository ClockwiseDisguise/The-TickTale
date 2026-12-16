import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { AccountPage } from '../../app/shell/AccountLobby';
import { AccountMenu } from '../../app/shell/AppHeader';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { notify } from '../../shared/ui/useToast';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { INNER_SLOTS, OUTER_SLOTS, entryById, resolveEntries, type Lobby3DEntry, type Lobby3DEntryId } from './entries';
import { EntryGlyph } from './glyphs';
import { loadIconCanvases } from './iconTextures';
import { createWheelScene, type WheelScene } from './scene';
import { createInscription } from './inscription';
import './lobby3d.css';

const INSCRIPTION = '钟声响起，故事即将开始。';
const ICON_IDS = [...INNER_SLOTS, ...OUTER_SLOTS];
const NO_ICONS = new Map<Lobby3DEntryId, HTMLCanvasElement>();

export interface LobbyPage3DProps {
  profile: UserProfile;
  activeRoom: RoomEntry | null;
  onNavigate(page: AccountPage): void;
  onResume(): void;
  onEnterSimulation?(): void;
  onLogout(): void;
}

export function LobbyPage3D({ profile, activeRoom, onNavigate, onResume, onEnterSimulation, onLogout }: LobbyPage3DProps) {
  const compact = useViewportMatch(compactViewportQuery);
  const reducedMotion = useViewportMatch('(prefers-reduced-motion: reduce)');
  const hasActiveRoom = activeRoom !== null;
  const isAdmin = profile.role === 'admin';
  const canSimulate = onEnterSimulation !== undefined;
  const entries = useMemo(() => resolveEntries({ hasActiveRoom, isAdmin, canSimulate }), [hasActiveRoom, isAdmin, canSimulate]);
  const available = useMemo(() => [...entries.inner, ...entries.outer].filter((entry): entry is Lobby3DEntry => entry !== null), [entries]);
  const entryMap = useMemo(() => new Map(available.map(entry => [entry.id, entry])), [available]);
  const entryMapRef = useRef(entryMap);
  useEffect(() => { entryMapRef.current = entryMap; }, [entryMap]);

  const [icons, setIcons] = useState<Map<Lobby3DEntryId, HTMLCanvasElement> | null>(null);
  const [failed, setFailed] = useState(false);
  const fallbackAnnounced = useRef(false);
  const [selected, setSelected] = useState<Lobby3DEntry | null>(null);
  const [cardVisible, setCardVisible] = useState(false);
  const [hovered, setHovered] = useState<Lobby3DEntryId | null>(null);
  const sceneRef = useRef<WheelScene | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const inscriptionRef = useRef<HTMLCanvasElement>(null);
  const ctaRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const openedRef = useRef(false);
  const cardTimer = useRef<number | null>(null);

  useEffect(() => {
    if (compact || icons) return;
    let alive = true;
    void loadIconCanvases(ICON_IDS).then(map => { if (alive) setIcons(map); }).catch(() => { if (alive) setIcons(new Map()); });
    return () => { alive = false; };
  }, [compact, icons]);

  const openEntry = useCallback((entry: Lobby3DEntry) => {
    if (openedRef.current) return;
    openedRef.current = true;
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement ? active : null;
    setHovered(null);
    setSelected(entry);
    if (compact) {
      setCardVisible(true);
      return;
    }
    sceneRef.current?.activate(entry.id);
    cardTimer.current = window.setTimeout(() => {
      cardTimer.current = null;
      setCardVisible(true);
    }, 1500);
  }, [compact]);

  const openRef = useRef(openEntry);
  useEffect(() => { openRef.current = openEntry; }, [openEntry]);

  const sceneIcons = compact ? NO_ICONS : icons;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !sceneIcons) return;
    setFailed(false);
    let scene: WheelScene;
    try {
      scene = createWheelScene(host, {
        entries: {
          inner: entries.inner.map(entry => entry?.id ?? null),
          outer: entries.outer.map(entry => entry?.id ?? null),
        },
        icons: sceneIcons,
        drawInscription: inscriptionRef.current && !reducedMotion
          ? createInscription(inscriptionRef.current, INSCRIPTION) : undefined,
        compact,
        reducedMotion,
        onHover: setHovered,
        onPick: id => {
          const entry = entryMapRef.current.get(id);
          if (entry) openRef.current(entry);
        },
      });
    } catch {
      setFailed(true);
      if (!fallbackAnnounced.current) {
        fallbackAnnounced.current = true;
        notify('当前设备不支持 3D 星环，已切换为列表视图。', 'info');
      }
      return;
    }
    sceneRef.current = scene;
    return () => {
      if (sceneRef.current === scene) sceneRef.current = null;
      scene.destroy();
    };
  }, [entries, sceneIcons, compact, reducedMotion]);

  const closeDialog = useCallback(() => {
    if (!openedRef.current) return;
    openedRef.current = false;
    if (cardTimer.current !== null) {
      window.clearTimeout(cardTimer.current);
      cardTimer.current = null;
    }
    setSelected(null);
    setCardVisible(false);
    if (!compact) sceneRef.current?.reset();
    const target = returnFocus.current;
    returnFocus.current = null;
    // The entry list is still inert until this update commits; defer focus past it.
    if (target) window.setTimeout(() => { if (document.contains(target)) target.focus(); }, 0);
  }, [compact]);

  useEffect(() => () => {
    if (cardTimer.current !== null) window.clearTimeout(cardTimer.current);
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeDialog();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selected, closeDialog]);

  useEffect(() => {
    if (cardVisible) ctaRef.current?.focus();
  }, [cardVisible]);

  const run = useCallback((entry: Lobby3DEntry) => {
    closeDialog();
    switch (entry.id) {
      case 'play': onNavigate('identity'); break;
      case 'simulation': onEnterSimulation?.(); break;
      case 'wiki': onNavigate('wiki'); break;
      case 'resume': onResume(); break;
      case 'friends': onNavigate('friends'); break;
      case 'profile': onNavigate('profile'); break;
      case 'welcome': onNavigate('welcome'); break;
      case 'settings': onNavigate('settings'); break;
      case 'admin': onNavigate('admin'); break;
      case 'about': onNavigate('about'); break;
      case 'classic': onNavigate('lobby-2d'); break;
    }
  }, [closeDialog, onNavigate, onEnterSimulation, onResume]);

  const loading = !compact && !icons && !failed;
  const pageClass = ['lobby3d-page', compact ? 'is-compact' : '', failed ? 'is-fallback' : ''].filter(Boolean).join(' ');

  return <main className={pageClass}>
    <div className="lobby3d-stage" ref={hostRef} aria-hidden="true" />
    <div className="lobby3d-stars" aria-hidden="true" />
    {!compact && !failed && <>
      <div className="lobby3d-stars lobby3d-stars--far" aria-hidden="true" />
      <div className={`lobby3d-inscription${reducedMotion ? ' is-written' : ''}`} hidden={!!selected}>
        <canvas ref={inscriptionRef} width="480" height="144" aria-hidden="true" />
        <span>{INSCRIPTION}</span>
        <button type="button" onClick={() => openEntry(entryMap.get('play')!)}>开始游戏</button>
      </div>
      {!selected && !hovered && <div className="lobby3d-phases" aria-hidden="true">✦　✧　◐　✧　✦</div>}
    </>}
    <header className="lobby3d-topbar">
      <div className="lobby3d-logo"><img src="/compact/icon.webp" width="28" height="28" alt="" /><span>The TickTale</span></div>
      <AccountMenu profile={profile} compact={compact} onProfile={() => onNavigate('profile')} onFriends={() => onNavigate('friends')} onWelcome={() => onNavigate('welcome')} onSettings={() => onNavigate('settings')} onAdmin={isAdmin ? () => onNavigate('admin') : undefined} onLogout={onLogout} />
    </header>

    <nav className="lobby3d-entrynav" aria-label="星空大厅入口" inert={selected !== null}>
      <p className="lobby3d-entrynav__title">星空大厅入口</p>
      <ul>
        {available.map(entry => <li key={entry.id} className={`lobby3d-entrynav__item lobby3d-entrynav__item--${entry.ring}`}>
          <button type="button" onClick={() => openEntry(entry)} onFocus={() => setHovered(entry.id)} onBlur={() => setHovered(null)}>
            <EntryGlyph id={entry.id} size={20} />
            <span>{entry.title}</span>
          </button>
        </li>)}
      </ul>
    </nav>

    {!failed && <div className={`lobby3d-hover${hovered ? ' is-visible' : ''}`} aria-hidden="true">{hovered ? entryById(hovered).title : ''}</div>}

    {loading && <div className="lobby3d-loading"><LoadingDots label="正在点亮星环…" /></div>}

    {cardVisible && selected && <section className="lobby3d-detail" role="dialog" aria-modal="false" aria-labelledby="lobby3d-detail-title">
      <header className="lobby3d-detail__head">
        <EntryGlyph id={selected.id} size={32} />
        <div className="lobby3d-detail__heading">
          <span className="eyebrow">{selected.ring === 'inner' ? '主入口' : '快捷入口'}</span>
          <h2 id="lobby3d-detail-title">{selected.title}</h2>
        </div>
        <button type="button" className="lobby3d-detail__close" aria-label="关闭详情，返回星环" onClick={closeDialog}><X size={16} /></button>
      </header>
      <p>{selected.description}</p>
      <button type="button" ref={ctaRef} className="button button--primary lobby3d-detail__cta" onClick={() => run(selected)}>{selected.cta}<ArrowRight size={17} /></button>
    </section>}
  </main>;
}
