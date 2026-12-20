import { useEffect, useId, useRef, useState } from 'react';
import { prefersReducedMotion } from '../../../shared/motionPreference';
import type { Phase } from '../model';
import './mobile-phase.css';

/** 仅在当前房间已连接且可见时挂载，首次收到的阶段作为起点。 */
export function MobilePhaseTransition({ phase }: { phase: Phase }) {
  const previous = useRef(phase);
  const [entering, setEntering] = useState<Phase>();

  useEffect(() => {
    const from = previous.current;
    previous.current = phase;
    const dusk = (from === 'setup' || from === 'day') && phase === 'night';
    const dawn = from === 'night' && phase === 'day';
    setEntering((dusk || dawn) && !prefersReducedMotion() ? phase : undefined);
  }, [phase]);

  if (entering !== phase) return null;
  const night = phase === 'night';
  return <div className="mobile-phase" aria-hidden="true" onAnimationEnd={event => {
    if (event.target === event.currentTarget) setEntering(undefined);
  }}>
    <div className="mobile-phase__sky">
      <VillageSky night={night} />
      <CelestialDial night={night} />
      <div className="mobile-phase__title">{night ? '入夜' : '天亮'}</div>
    </div>
  </div>;
}

function CelestialDial({ night }: { night: boolean }) {
  const id = useId();
  return <svg className="mobile-phase__dial" viewBox="-120 -120 240 240" fill="none" focusable="false">
    <defs>
      <linearGradient id={`${id}-sun`} x1=".6" y1="0" x2=".4" y2="1">
        <stop stopColor="#fff2a5" /><stop offset=".5" stopColor="#ffbe48" /><stop offset="1" stopColor="#f27330" />
      </linearGradient>
      <linearGradient id={`${id}-moon`} x2=".75" y2="1">
        <stop stopColor="#fff5cd" /><stop offset=".38" stopColor="#effaff" /><stop offset="1" stopColor="#a4d6ff" />
      </linearGradient>
      <mask id={`${id}-phase`} maskUnits="userSpaceOnUse" x="-56" y="-56" width="112" height="112">
        <circle r="49" fill="white" />
        <circle className="mobile-phase__cutout" cx="21" cy="-17" r="43" fill="black" />
      </mask>
    </defs>
    <g className="mobile-phase__rim" stroke="currentColor">
      <circle r="104" strokeOpacity=".45" strokeWidth=".65" />
      <circle r="98" strokeWidth="1.5" />
      <circle r="94" strokeOpacity=".65" strokeWidth=".65" />
      <circle r="90" pathLength="60" strokeDasharray=".1 .9" strokeWidth="5" />
      <circle r="86" pathLength="12" strokeDasharray=".04 .96" strokeWidth="13" />
      <circle r="77" strokeWidth=".85" />
      <circle r="66" strokeWidth=".6" strokeOpacity=".7" strokeDasharray="1 3.8" />
      <path fill="currentColor" d="M0-114 4-104 0-94-4-104Z M114 0 104 4 94 0 104-4Z M0 114 4 104 0 94-4 104Z M-114 0-104 4-94 0-104-4Z" />
      <path fill="currentColor" transform="rotate(45)" d="M0-108 3-104 0-100-3-104Z M108 0 104 3 100 0 104-3Z M0 108 3 104 0 100-3 104Z M-108 0-104 3-100 0-104-3Z" />
    </g>
    <g className="mobile-phase__orb">
      <g mask={`url(#${id}-phase)`}>
        <circle r="49" fill={`url(#${id}-sun)`} />
        <circle className="mobile-phase__moon" r="49" fill={`url(#${id}-moon)`} />
        <circle r="47.5" stroke="#fffce0" opacity=".8" />
      </g>
      {night
        ? <path className="mobile-phase__detail" fill="#fff4c3" d="M21-28Q22-17 29-15 22-13 21-2 20-13 13-15 20-17 21-28 M42-35l1 5 3 1-3 1-1 5-1-5-3-1 3-1Z M5-4l1 4 2 1-2 1-1 4-1-4-2-1 2-1Z" />
        : <g className="mobile-phase__detail" stroke="#cb782b">
          <circle r="56" pathLength="20" strokeDasharray=".07 .93" strokeWidth="4" />
          <circle r="58" pathLength="10" strokeDasharray=".035 .965" strokeWidth="8" />
        </g>}
    </g>
  </svg>;
}

function VillageSky({ night }: { night: boolean }) {
  const pine = useId();
  return <svg className="mobile-phase__village" viewBox="0 0 360 684" preserveAspectRatio="none" fill="none" focusable="false">
    {night ? <g fill="#fff6cd">
      <path stroke="#cdeaff" strokeWidth="1.7" strokeLinecap="round" opacity=".75"
        d="M22 121h0M56 92h0M115 122h0M202 81h0M97 143h0M144 90h0M280 120h0M252 149h0M317 90h0M329 165h0M45 164h0M85 179h0M188 137h0M19 233h0M62 209h0M27 277h0M13 318h0M46 372h0M82 348h0M296 194h0M307 235h0M325 271h0M347 226h0M283 352h0M336 371h0M94 432h0M273 428h0M14 419h0M39 456h0M133 478h0M186 440h0M331 449h0" />
      <path d="M32 188l1 5 3 1-3 1-1 5-1-5-3-1 3-1Z M87 113l1 6 4 1-4 1-1 6-1-6-4-1 4-1Z M284 141l1 4 2 1-2 1-1 4-1-4-2-1 2-1Z M325 301l1 6 3 1-3 1-1 6-1-6-3-1 3-1Z M56 348l1 3 2 1-2 1-1 3-1-3-2-1 2-1Z M105 457l1 4 2 1-2 1-1 4-1-4-2-1 2-1Z" />
    </g> : <path className="mobile-phase__birds" stroke="#754526" strokeLinecap="round" strokeWidth="1.8"
      d="M62 465q7-.8 11 5 2-8 11-10M91 475q6 .2 10 5 1-6 7-8M112 448q5 1 7 4 2-5 7-6" />}
    <g className="mobile-phase__clouds" fill="currentColor">
      <path opacity=".55" d="M-20 210q38-1 51-9t29 3q8-11 26-4l35 10Z M272 322q15-7 24-5 19-18 39-7 10-22 57-15v27Z M21 431q11-8 18-6 23-12 35-3 12-1 30 9Z" />
      <path opacity=".35" d="M212 154q32-9 41-7t15-5q17-16 34-4 23-32 87-28v44Z M-15 318q35-11 43-7 18-17 35-2 18-6 35 9Z M264 438q30-13 39-10 23-21 71-14v24Z" />
      <path d="M-30 214h161m114 113h163M-15 323H65m174-164h156M14 435h53" stroke="currentColor" strokeWidth="1.3" />
    </g>
    <path fill={night ? '#344a6d' : '#e69b61'} d="M0 471 32 486 61 482 76 491 99 486 150 505 192 498 212 504 257 489 277 491 306 473 325 477 360 457V702H0Z" />
    <path fill={night ? '#253857' : '#cd764a'} d="M0 489 25 498 46 494 71 511 110 507 152 533 174 524 206 528 245 509 259 512 319 487 337 490 360 480V729H0Z" />
    <g fill="var(--roof)">
      <defs><path id={pine} d="M-10 0-6-10-12-9-5-22-9-20-2-34-6-32 0-50 6-32 3-34 10-19 5-22 11-8 6-10 12 0Z" /></defs>
      <use href={`#${pine}`} transform="translate(5 523) scale(1.5)" />
      <use href={`#${pine}`} transform="translate(22 520) scale(.84)" />
      <use href={`#${pine}`} transform="translate(39 530) scale(1.49)" />
      <use href={`#${pine}`} transform="translate(58 535) scale(.77)" />
      <use href={`#${pine}`} transform="translate(272 516) scale(.64)" />
      <use href={`#${pine}`} transform="translate(319 516) scale(.95)" />
      <use href={`#${pine}`} transform="translate(340 512) scale(1.34)" />
      <use href={`#${pine}`} transform="translate(358 510) scale(.98)" />
      <path d="M0 504 37 512 60 520 82 503 103 521H121L135 509 152 522V542H173V533L193 521 208 532V521L226 507 252 521 275 506 291 510 306 497 321 505 360 488V744H0Z" />
      <g transform="translate(244 481)">
        <path d="M-15 62V3L-19-2H-15V-9L-19-10Q-8-15 0-53 7-16 19-10L15-9V-2H19L15 3V62Z" />
        <path d="M0-60V-41M-4-54H4M-16-15V-6M16-15V-6" stroke="var(--roof)" strokeWidth="1.7" />
        <circle r="2.4" cy="-54" />
        <circle cy="8" r="9.8" fill="var(--windows)" />
        <path d="M-4 5 0 8 3 .5" stroke="var(--roof)" strokeWidth="1.6" fill="none" />
        <path d="M-7 33v-9h3v9zm11 0v-9h3v9z" fill="var(--windows)" />
      </g>
    </g>
    <path fill="var(--windows)" d="M76 523h3v6h-3z M84 523h3v6h-3z M103 531h3v5h-3z M130 532h4v6h-4z M139 532h4v6h-4z M187 540h3v6h-3z M195 540h3v6h-3z M221 525h3v5h-3z M274 525h4v7h-4z M283 525h4v7h-4z M302 511h3v6h-3z M310 511h3v6h-3z" />
    <path fill={night ? '#0a172d' : '#60382e'} d="M0 521 55 545 120 552 158 566 208 558 258 545 283 550 333 517 360 525V720H0Z" />
  </svg>;
}
