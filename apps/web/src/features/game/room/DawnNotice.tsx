import { useEffect, useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { RoomSnapshot } from '../model';
import { InformationCard } from '../night/NightInformation';
import { PlayerToken } from '../selection/SelectionTokens';
import { GAME_COPY } from '../text/gameCopy';
import { playerName } from '../text/playerName';
import { prefersReducedMotion } from '../../../shared/motionPreference';

function readSeen(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function skyDelay() {
  if (prefersReducedMotion()) return 0;
  const value = getComputedStyle(document.querySelector('.game-app') ?? document.documentElement).getPropertyValue('--sky-duration').trim();
  const duration = value ? parseFloat(value) * (value.endsWith('ms') ? 1 : 1000) : 720;
  return (Number.isFinite(duration) ? duration : 720) + 80;
}

export function useDawnNotice(snapshot: RoomSnapshot, viewerScope: string, active: boolean, blocked: boolean) {
  const storageKey = `ticktale.dawn-seen:${viewerScope}:${snapshot.gameId ?? snapshot.startedAt}`;
  const id = snapshot.phase === 'day' && snapshot.dayStage === 'chat' && snapshot.dawn?.day === snapshot.round ? String(snapshot.dawn.day) : null;
  const [seen, setSeen] = useState(() => ({ key: storageKey, day: readSeen(storageKey) }));
  const [shown, setShown] = useState<string | null>(null);
  const token = id === null ? null : `${storageKey}:${id}`;
  const acknowledged = (seen.key === storageKey ? seen.day : readSeen(storageKey)) === id;
  useEffect(() => {
    setShown(null);
    if (!token || !active || blocked || acknowledged) return;
    let observer: MutationObserver | undefined;
    let retry: number | undefined;
    const afterBlur = () => {
      window.clearTimeout(retry);
      retry = window.setTimeout(present, 0);
    };
    function stop() {
      document.removeEventListener('focusout', afterBlur);
      window.clearTimeout(retry);
      observer?.disconnect();
    }
    function present() {
      if (document.querySelector('dialog[open], [data-modal-exit]')) return;
      if (document.activeElement?.matches('textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable=true]')) return;
      stop();
      setShown(token);
    }
    const timer = window.setTimeout(() => {
      document.addEventListener('focusout', afterBlur);
      observer = new MutationObserver(present);
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
      present();
    }, skyDelay());
    return () => { window.clearTimeout(timer); stop(); };
  }, [token, active, blocked, acknowledged]);
  function acknowledge() {
    setShown(null); setSeen({ key: storageKey, day: id });
    try { if (id !== null) sessionStorage.setItem(storageKey, id); } catch { /* Keep this session's in-memory acknowledgement. */ }
  }
  return { visible: !!token && shown === token && active && !blocked && !acknowledged, acknowledge };
}

export function DawnDialog({ snapshot, onClose }: { snapshot: RoomSnapshot; onClose(): void }) {
  const { seats, dawn, journal } = snapshot;
  const deathIds = dawn?.deathIds ?? [];
  const announcedDeath = journal.some(({ audience, day, phase, event }) =>
    audience.kind === 'public' && day + 1 === dawn?.day && phase === 'night'
    && event.type === 'life.announced' && event.atDawn === false && !event.alive);
  // Only public dawn announcements can reveal a revival, never the private night state.
  const revived = journal.flatMap(({ audience, day, event }) =>
    audience.kind === 'public' && day === dawn?.day && event.type === 'life.announced' && event.atDawn && event.alive
      ? [String(event.seat)] : []);
  return <Modal period="day" title={GAME_COPY.dawn.title} onClose={onClose} footer={<button className="button button--primary" onClick={onClose}>{GAME_COPY.dawn.confirm}</button>}>
    {!deathIds.length && !revived.length && <p className="dawn-no-deaths dawn-receipt">{announcedDeath ? '昨夜没有其他人死亡' : GAME_COPY.dawn.noDeaths}</p>}
    {[
      { ids: deathIds, intro: GAME_COPY.dawn.deathsIntro, label: GAME_COPY.dawn.deathsLabel },
      { ids: revived, intro: GAME_COPY.dawn.revivalsIntro, label: GAME_COPY.dawn.revivalsLabel },
    ].map(({ ids, intro, label }) => ids.length > 0 && <div key={label}>
      <p className="dawn-receipt">{intro}</p>
      <InformationCard label={label} className="dawn-receipt dawn-receipt--deaths">{ids.map(id => {
        const seat = seats.find(item => item.id === id || String(item.number) === id);
        return <div className="information-card__item" role="listitem" key={id}>
          <PlayerToken seat={seat} showRevealedRole={false} avatars />
          <span className="information-card__label">{seat ? playerName(seat.number, seat.name) : id}</span>
        </div>;
      })}</InformationCard>
    </div>)}
  </Modal>;
}
