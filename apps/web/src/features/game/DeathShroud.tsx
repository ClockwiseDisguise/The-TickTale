import { useLayoutEffect, useRef, useState } from 'react';
import '../../styles/death-shroud.css';

/** Restored deaths stay still; only a visible alive → dead change unfurls the cloth. */
export function DeathShroud({ alive }: { alive: boolean }) {
  const previousAlive = useRef(alive);
  const [arriving, setArriving] = useState(false);
  useLayoutEffect(() => {
    setArriving(previousAlive.current && !alive);
    previousAlive.current = alive;
  }, [alive]);
  if (alive) return null;
  return <span className={`seat-death${arriving ? ' seat-death--arriving' : ''}`} role="img" aria-label="死亡幕布" onAnimationEnd={() => setArriving(false)}>
    <img src="/grimoire/death-shroud.svg" alt="" draggable={false} />
  </span>;
}
