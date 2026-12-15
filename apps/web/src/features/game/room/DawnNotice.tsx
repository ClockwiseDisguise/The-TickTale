import { useEffect, useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { RoomSnapshot, Seat } from '../model';
import { InformationCard } from '../night/NightInformation';
import { PlayerToken } from '../selection/SelectionTokens';
import { GAME_COPY } from '../text/gameCopy';
import { playerName } from '../text/playerName';

function readSeen(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function skyDelay() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  const value = getComputedStyle(document.querySelector('.game-app') ?? document.documentElement).getPropertyValue('--sky-duration').trim();
  const duration = value ? parseFloat(value) * (value.endsWith('ms') ? 1 : 1000) : 720;
  return (Number.isFinite(duration) ? duration : 720) + 80;
}

export function useDawnNotice(snapshot: RoomSnapshot, viewerScope: string, active: boolean, blocked: boolean) {
  const storageKey = `ticktale.dawn-seen:${viewerScope}:${snapshot.gameId ?? snapshot.startedAt}`;
  const id = snapshot.phase === 'day' && snapshot.dawn?.day === snapshot.round ? String(snapshot.dawn.day) : null;
  const [seen, setSeen] = useState(() => ({ key: storageKey, day: readSeen(storageKey) }));
  const [shown, setShown] = useState<string | null>(null);
  const token = id === null ? null : `${storageKey}:${id}`;
  const acknowledged = (seen.key === storageKey ? seen.day : readSeen(storageKey)) === id;
  useEffect(() => {
    setShown(null);
    if (!token || !active || blocked || acknowledged) return;
    let observer: MutationObserver | undefined;
    const timer = window.setTimeout(() => {
      const present = () => {
        if (document.querySelector('dialog[open], [data-modal-exit]')) return;
        observer?.disconnect();
        setShown(token);
      };
      observer = new MutationObserver(present);
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
      present();
    }, skyDelay());
    return () => { window.clearTimeout(timer); observer?.disconnect(); };
  }, [token, active, blocked, acknowledged]);
  function acknowledge() {
    setShown(null); setSeen({ key: storageKey, day: id });
    try { if (id !== null) sessionStorage.setItem(storageKey, id); } catch { /* Keep this session's in-memory acknowledgement. */ }
  }
  return { visible: !!token && shown === token && active && !blocked && !acknowledged, acknowledge };
}

export function DawnDialog({ deathIds, seats, onClose }: { deathIds: readonly string[]; seats: Seat[]; onClose(): void }) {
  return <Modal period="day" title={GAME_COPY.dawn.title} onClose={onClose} footer={<button className="button button--primary" onClick={onClose}>{GAME_COPY.dawn.confirm}</button>}>
    {!deathIds.length ? <p className="dawn-no-deaths dawn-receipt">{GAME_COPY.dawn.noDeaths}</p> : <>
      <p className="dawn-receipt">{GAME_COPY.dawn.deathsIntro}</p>
      <InformationCard label={GAME_COPY.dawn.deathsLabel} className="dawn-receipt dawn-receipt--deaths">{deathIds.map(id => {
        const seat = seats.find(item => item.id === id);
        return <div className="information-card__item" role="listitem" key={id}>
          <PlayerToken seat={seat} showRevealedRole={false} avatars />
          <span className="information-card__label">{seat ? playerName(seat.number, seat.name) : id}</span>
        </div>;
      })}</InformationCard>
    </>}
  </Modal>;
}
