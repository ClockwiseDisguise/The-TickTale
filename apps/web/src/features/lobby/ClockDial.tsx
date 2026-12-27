import { memo, useEffect, useId, useRef } from 'react';
import { ClockOuterRing, ClockRadialRing, ClockTextureRing } from './ClockRingArtwork';

const ROMAN_NUMBERS: Record<string, string> = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV', '5': 'V' };
// Static engine-turned lines; generated once rather than on animation frames.
const ENGINE_LINES = Array.from({ length: 7 }, (_, band) => Array.from({ length: 241 }, (_, point) => {
  const angle = point * Math.PI / 120;
  const radius = 680 + Math.sin(angle * 36 + band * .5) * 7 + band * 4;
  return `${point ? 'L' : 'M'} ${(Math.cos(angle) * radius).toFixed(2)} ${(Math.sin(angle) * radius).toFixed(2)}`;
}).join(' ') + ' Z');

const SECOND_MARKS = Array.from({ length: 12 }, (_, index) =>
  <path key={index} transform={`rotate(${index * 30})`} stroke="currentColor"
    d={index % 3 === 0 ? 'M 0 -121 V -134' : 'M 0 -127 V -134'} strokeWidth={index % 3 === 0 ? 2.8 : 2} />);

function SecondsDial() {
  return <svg className="clock-dial__subdial" viewBox="0 0 300 300" focusable="false">
    <circle cx="150" cy="150" r="146" fill="#1e3038" fillOpacity=".92" />
    <g transform="translate(150 150)">
      <circle r="146" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle r="139" fill="none" stroke="currentColor" strokeWidth="1.2" />
      {SECOND_MARKS}
      <g className="clock-dial__seconds" textAnchor="middle" dominantBaseline="central">
        <text y="-100" dy="-2 4">60</text><text x="100" dy="-2 4">15</text>
        <text y="100" dy="-2 4">30</text><text x="-100" dy="-2 4">45</text>
      </g>
      <text className="clock-dial__maker" y="180" textAnchor="middle">THE TICKTALE</text>
      <path d="M -52 197 H -8 M 8 197 H 52 M 0 193 L 4 197 L 0 201 L -4 197 Z" fill="none" stroke="currentColor" />
    </g>
    <g className="clock-dial__subdial-hand">
      <g transform="translate(150 150)">
        <path d="M 0 -79 L 5 -66 L 0 -58 L -5 -66 Z M 0 -58 V 16 M 0 16 L 4 23 L 0 30 L -4 23 Z"
          fill="none" stroke="var(--clock-numeral)" strokeWidth="2.4" />
        <circle r="7" fill="var(--clock-metal)" /><circle r="3.5" fill="#172c37" />
      </g>
    </g>
  </svg>;
}

/** Every ring and the vector hand are registered to the same off-screen center.
 * Rotate full-size HTML wrappers: SVG view-box origins can be displaced when
 * the viewBox begins at negative coordinates, as this dial's does.
 */
export const ClockDial = memo(function ClockDial({ vertical = false, atZero = false, entryNumbers = '312' }: {
  vertical?: boolean; atZero?: boolean; entryNumbers?: string;
}) {
  const dial = useRef<HTMLDivElement>(null);
  const metalId = useId();
  useEffect(() => {
    const element = dial.current;
    if (!element) return;
    const finishEntrance = () => { element.dataset.entered = 'true'; };
    const onAnimationEnd = (event: AnimationEvent) => {
      if (event.animationName === 'clock-hand-arrive') finishEntrance();
      if (event.animationName === 'clock-login-turn') delete element.dataset.loginTurn;
    };
    element.addEventListener('animationend', onAnimationEnd);
    const secondHand = element.querySelector<SVGGElement>('.clock-dial__subdial-hand');
    // CSS drives the sweep; re-anchor its phase to the wall clock whenever it becomes visible.
    const align = () => {
      if (!secondHand) return;
      const now = new Date();
      const phase = (now.getSeconds() + now.getMilliseconds() / 1000) * 1000;
      const animations = typeof secondHand.getAnimations === 'function' ? secondHand.getAnimations() : [];
      if (animations.length) { animations.forEach(animation => { animation.currentTime = phase; }); }
      else { secondHand.style.animationDelay = `-${phase / 1000}s`; }
    };
    let visible = typeof IntersectionObserver === 'undefined';
    const update = () => {
      const active = visible && !document.hidden;
      element.style.setProperty('--clock-ambient-play-state', active ? 'running' : 'paused');
      if (active) align();
    };
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      update();
    }) : null;
    observer?.observe(element);
    document.addEventListener('visibilitychange', update);
    update();
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update); element.removeEventListener('animationend', onAnimationEnd); };
  }, []);
  return <div ref={dial} className="clock-dial" aria-hidden="true">
    <div className="clock-dial__face-arrival">
    <div className="clock-dial__enamel" />
    <div className="clock-dial__rim">
    <svg className="clock-dial__bezel" viewBox="-1000 -1000 2000 2000" focusable="false">
      <defs>
        <linearGradient id={metalId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ad834a" />
          <stop offset=".25" stopColor="#f1d397" />
          <stop offset=".45" stopColor="#ddb774" />
          <stop offset=".7" stopColor="#a37b44" />
          <stop offset="1" stopColor="#efd193" />
        </linearGradient>
      </defs>
      <circle r="993" fill="none" stroke={`url(#${metalId})`} strokeWidth="30" />
      <circle r="981" fill="none" stroke="#78512b" strokeWidth="3" />
      <circle r="978" fill="none" stroke="#0b171c" strokeWidth="3" />
      <circle r="974" fill="none" stroke="#d0b078" strokeWidth="2" />
      {Array.from({ length: 12 }, (_, index) => <g key={index} transform={`rotate(${index * 30 + 15}) translate(0 -993)`}>
        <path d="M -12 0 H -7 M 7 0 H 12" stroke="#fff3cf" strokeOpacity=".65" />
        <circle r="5" fill="var(--clock-copper)" stroke="#55432c" strokeWidth="1.5" />
        <path d="M -2 -2 L 2 2" stroke="#59452d" strokeWidth="1.2" />
      </g>)}
    </svg>
    </div>
    <div className="clock-dial__rim clock-dial__rim--folded"><ClockOuterRing /></div>
    <ClockTextureRing />
    <div className="clock-dial__inner clock-dial__inner--engine">
    <svg className="clock-dial__engraving" viewBox="-1000 -1000 2000 2000" focusable="false">
      <g className="clock-dial__engine-work">{ENGINE_LINES.map((path, index) => <path key={index} d={path} />)}</g>
    </svg>
    </div>
    <div className="clock-dial__inner clock-dial__inner--chapter">
    <svg className="clock-dial__engraving" viewBox="-1000 -1000 2000 2000" focusable="false">
      <g className="clock-dial__chapter-ring">
        <circle r="726" strokeWidth="4.5" /><circle r="716" strokeWidth="2" /><circle r="657" strokeWidth="3.5" />
        {Array.from({ length: 72 }, (_, index) => <g key={index} transform={`rotate(${index * 5})`}>
          <path d={index % 6 === 0 ? 'M 0 -716 L 0 -729 M -3 -733 L 0 -737 L 3 -733' : 'M 0 -719 L 0 -725'} strokeWidth={index % 6 === 0 ? 3 : 2} />
        </g>)}
      </g>
    </svg>
    </div>
    <div className="clock-dial__rotor">
      <ClockRadialRing />
      <svg viewBox="-1000 -1000 2000 2000" focusable="false">
        <circle r="952" fill="none" stroke="var(--clock-metal)" strokeWidth="3.5" />
        <circle r="938" fill="none" stroke="var(--clock-metal)" strokeOpacity=".3" />
        <circle r="748" fill="none" stroke="var(--clock-metal)" strokeOpacity=".35" />
        {Array.from({ length: 120 }, (_, index) => {
          const angle = index * Math.PI / 60;
          const major = index % 10 === 0;
          const inner = major ? 893 : index % 5 === 0 ? 906 : 918;
          return <line key={index} x1={-Math.cos(angle) * inner} y1={Math.sin(angle) * inner}
            x2={-Math.cos(angle) * 946} y2={Math.sin(angle) * 946}
            stroke={major ? '#fff0bf' : 'var(--clock-metal)'} strokeWidth={major ? 6 : index % 5 === 0 ? 4 : 2.6} />;
        })}
        {Array.from({ length: 12 }, (_, index) => {
          const numeral = ROMAN_NUMBERS[entryNumbers[index % entryNumbers.length]!];
          // Place each numeral opposite the turn that brings it upright under the hand.
          const rotation = index * (vertical ? 30 : -30);
          return <g key={index} transform={`rotate(${rotation}) translate(${vertical ? '0 -837' : '-837 0'})`}>
            {index === 0 && <text textAnchor="middle" dominantBaseline="central" className="clock-dial__departing-zero">{atZero ? numeral : 'N'}</text>}
            <text textAnchor="middle" dominantBaseline="central" className="clock-dial__numeral">{atZero && index === 0 ? 'N' : numeral}</text>
            <path d="M -5 77 L 0 70 L 5 77 L 0 84 Z" fill="var(--clock-copper)" />
          </g>;
        })}
      </svg>
    </div>
    <SecondsDial />
    </div>
    <div className="clock-dial__hand-arrival">
    <svg className="clock-dial__hand" viewBox="0 0 67 445" preserveAspectRatio="none" focusable="false" aria-hidden="true">
      <g fill="currentColor">
        <path fillRule="evenodd" d="M33.5 0 49 32l8 5.5-9 6L42 31l-8.5 9-8.5-9-6 12.5-9-6 8-5.5ZM33.5 15l-4.8 7 4.8 6.5 4.8-6.5Z" />
        <path d="M33.5 27c-3 7-9 14-9 20s5 12 9 16c4-4 9-10 9-16s-6-13-9-20Z" fill="none" stroke="currentColor" strokeWidth="3.8" />
        <circle cx="33.5" cy="67.5" r="4" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <path d="M33.5 72c1 9 1.5 13 4 15l10 3-10 3c-2.5 3-3 12-3.2 17h-1.6c-.2-5-.7-14-3.2-17l-10-3 10-3c2.5-2 3-6 4-15Z" />
        <path d="M32.6 105h1.8l2.1 184h-6Z" />
        <path d="m49 334 8-13-23.5-29L10 321l23.5 30 4-5" fill="none" stroke="currentColor" strokeWidth="7" strokeLinejoin="miter" />
        <path d="m20.5 344-16 20 29 38 29-38-29-37-5 8" fill="none" stroke="currentColor" strokeWidth="7" strokeLinejoin="miter" />
        <path d="m33.5 398 3 10h-6Zm-3 43 3 4 3-4Z" />
        <circle cx="33.5" cy="422.75" r="17" fill="none" stroke="currentColor" strokeWidth="5" />
        <path fillRule="evenodd" d="M44.3 422.75a10.8 10.8 0 1 1-21.6 0 10.8 10.8 0 1 1 21.6 0Zm-8.8 0a2 2 0 1 0-4 0 2 2 0 1 0 4 0Z" />
      </g>
    </svg>
    </div>
  </div>;
});
