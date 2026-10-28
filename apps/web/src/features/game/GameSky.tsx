import { useEffect, useId, useState } from 'react';
import type { Phase } from './model';
import '../../styles/game-sky.css';

/** Settlement keeps the sky of the phase that ended the game. */
export function useSkyPhase(phase: Phase): 'day' | 'night' {
  const [sky, setSky] = useState<'day' | 'night'>(phase === 'night' ? 'night' : 'day');
  useEffect(() => { if (phase !== 'finished') setSky(phase === 'night' ? 'night' : 'day'); }, [phase]);
  return sky;
}

export function GameSky() {
  const id = useId();
  return <div className="game-sky" aria-hidden="true">
    <div className="game-sky__night" />
    <svg className="game-sky__orb" viewBox="0 0 200 200" focusable="false">
      <defs>
        <linearGradient id={`${id}-sun`} x1="0" y1="1" x2=".85" y2="0"><stop stopColor="#e56857" /><stop offset=".7" stopColor="#f6ad42" /><stop offset="1" stopColor="#ffdc83" /></linearGradient>
        <linearGradient id={`${id}-moon`} x1="0" y1="1" x2=".8" y2="0"><stop stopColor="#858cdb" /><stop offset=".7" stopColor="#a9d0ef" /><stop offset="1" stopColor="#deedf7" /></linearGradient>
        <mask id={`${id}-phase`} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200">
          <circle cx="100" cy="100" r="96" fill="white" />
          <circle className="game-sky__cutout" cx="145" cy="54" r="80" fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${id}-phase)`}>
        <circle cx="100" cy="100" r="96" fill={`url(#${id}-sun)`} />
        <circle className="game-sky__moon" cx="100" cy="100" r="96" fill={`url(#${id}-moon)`} />
      </g>
    </svg>
  </div>;
}
