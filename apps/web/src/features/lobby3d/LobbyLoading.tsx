import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useCopy } from '../../shared/i18n';
import { useReducedMotion } from '../../shared/motionPreference';
import { PersonalLoadingEmblem } from '../../shared/ui/LoadingDots';
import './lobbyLoading.css';

export function LobbyLoading({ progress }: { progress: number }) {
  const { lobby } = useCopy();
  const reduced = useReducedMotion();
  const current = useRef(0);
  const [percent, setPercent] = useState(0);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (progress < current.current) {
      current.current = 0;
      setPercent(0);
      setFinished(false);
    }
    if (reduced) {
      current.current = progress;
      setPercent(progress);
      return;
    }
    const from = current.current;
    if (from === progress) return;
    const start = performance.now();
    let frame = requestAnimationFrame(advance);
    function advance() {
      // A cached scene still gets a full sweep, without delaying the scene itself.
      current.current = Math.min(progress, from + (performance.now() - start) / 4);
      setPercent(Math.floor(current.current));
      if (current.current < progress) frame = requestAnimationFrame(advance);
    }
    return () => cancelAnimationFrame(frame);
  }, [progress, reduced]);

  useEffect(() => {
    if (percent !== 100) return;
    const timer = window.setTimeout(() => setFinished(true), 200);
    return () => window.clearTimeout(timer);
  }, [percent]);

  if (finished || (reduced && progress === 100)) return null;
  return <div className={`lobby3d-loading${percent === 100 ? ' is-complete' : ''}`}
    role="progressbar" aria-label={lobby.skyLoading} aria-valuenow={percent}>
    <div className="lobby3d-loading__ring">
      <div className="lobby3d-loading__light" style={{ '--lit': `${percent}%` } as CSSProperties} />
      <div className="lobby3d-loading__center"><PersonalLoadingEmblem /><span>{percent}%</span></div>
    </div>
    <div>{lobby.skyLoading}…</div>
  </div>;
}
