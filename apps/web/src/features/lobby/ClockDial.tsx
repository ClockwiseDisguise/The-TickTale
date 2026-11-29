import { memo, useEffect, useId, useRef } from 'react';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
// Static engine-turned lines; generated once rather than on animation frames.
const ENGINE_LINES = Array.from({ length: 7 }, (_, band) => Array.from({ length: 241 }, (_, point) => {
  const angle = point * Math.PI / 120;
  const radius = 680 + Math.sin(angle * 36 + band * .5) * 7 + band * 4;
  return `${point ? 'L' : 'M'} ${(Math.cos(angle) * radius).toFixed(2)} ${(Math.sin(angle) * radius).toFixed(2)}`;
}).join(' ') + ' Z');
/** Every ring and the image hand are registered to the same off-screen center.
 * Rotate full-size HTML wrappers: SVG view-box origins can be displaced when
 * the viewBox begins at negative coordinates, as this dial's does.
 */
export const ClockDial = memo(function ClockDial({ vertical = false }: { vertical?: boolean }) {
  const dial = useRef<HTMLDivElement>(null);
  const metalId = useId();
  useEffect(() => {
    const element = dial.current;
    if (!element) return;
    let visible = typeof IntersectionObserver === 'undefined';
    const update = () => element.style.setProperty('--clock-ambient-play-state', visible && !document.hidden ? 'running' : 'paused');
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      update();
    }) : null;
    observer?.observe(element);
    document.addEventListener('visibilitychange', update);
    update();
    return () => { observer?.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);
  return <div ref={dial} className="clock-dial" aria-hidden="true">
    <div className="clock-dial__enamel" />
    <div className="clock-dial__rim">
    <svg className="clock-dial__bezel" viewBox="-1000 -1000 2000 2000" focusable="false">
      <defs>
        <linearGradient id={metalId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9a733f" />
          <stop offset=".25" stopColor="#fff1bd" />
          <stop offset=".45" stopColor="#d5ab61" />
          <stop offset=".7" stopColor="#695235" />
          <stop offset="1" stopColor="#efd69d" />
        </linearGradient>
      </defs>
      <circle r="977" fill="none" stroke={`url(#${metalId})`} strokeWidth="22" />
      <circle r="989" fill="none" stroke="#fff2c9" strokeOpacity=".65" strokeWidth="1.5" />
      <circle r="964" fill="none" stroke="#0b171c" strokeWidth="4" />
      <circle r="961" fill="none" stroke="#d0b078" strokeOpacity=".55" strokeWidth="1" />
      {Array.from({ length: 12 }, (_, index) => <g key={index} transform={`rotate(${index * 30 + 15})`}>
        <path d="M -9 -977 H -5 M 5 -977 H 9" stroke="#fff3cf" strokeOpacity=".5" />
        <circle cy="-977" r="3.5" fill="var(--clock-copper)" stroke="#55432c" strokeWidth="1.2" />
        <path d="M -1.5 -978.5 L 1.5 -975.5" stroke="#59452d" strokeWidth=".9" />
      </g>)}
    </svg>
    <img className="clock-dial__outer" src="/clock-lobby/circle-ext-large-whole.png" alt="" draggable={false} />
    </div>
    <img className="clock-dial__texture" src="/clock-lobby/circle-texture-whole.png" alt="" draggable={false} />
    <div className="clock-dial__inner clock-dial__inner--engine">
    <svg className="clock-dial__engraving" viewBox="-1000 -1000 2000 2000" focusable="false">
      <g className="clock-dial__engine-work">{ENGINE_LINES.map((path, index) => <path key={index} d={path} />)}</g>
    </svg>
    </div>
    <div className="clock-dial__inner clock-dial__inner--chapter">
    <svg className="clock-dial__engraving" viewBox="-1000 -1000 2000 2000" focusable="false">
      <g className="clock-dial__chapter-ring">
        <circle r="726" strokeWidth="1.5" /><circle r="716" strokeWidth=".7" /><circle r="657" strokeWidth="1" />
        {Array.from({ length: 72 }, (_, index) => <g key={index} transform={`rotate(${index * 5})`}>
          <path d={index % 6 === 0 ? 'M 0 -716 L 0 -729 M -3 -733 L 0 -737 L 3 -733' : 'M 0 -719 L 0 -725'} strokeWidth={index % 6 === 0 ? 1.8 : .8} />
        </g>)}
      </g>
    </svg>
    </div>
    <svg className="clock-dial__engraving" viewBox="-1000 -1000 2000 2000" focusable="false">
      <g className="clock-dial__subdial" transform="translate(-375 -310)">
        <circle r="145" fill="#112731" fillOpacity=".55" stroke="currentColor" strokeWidth="1.5" />
        <circle r="138" fill="none" stroke="currentColor" strokeWidth=".8" />
        <circle r="100" fill="none" stroke="currentColor" strokeWidth=".7" />
        {Array.from({ length: 60 }, (_, index) => <path key={index} d={`M 0 -${index % 5 === 0 ? 117 : 127} L 0 -135`} transform={`rotate(${index * 6})`} stroke="currentColor" strokeWidth={index % 5 === 0 ? 2 : .8} />)}
        <text y="-72" textAnchor="middle">60</text><text x="78" y="7" textAnchor="middle">15</text><text y="85" textAnchor="middle">30</text><text x="-78" y="7" textAnchor="middle">45</text>
        <path d="M 0 24 L 0 -94 M -4 -86 L 0 -101 L 4 -86" transform="rotate(38)" fill="none" stroke="var(--clock-accent)" strokeWidth="2" />
        <circle r="7" fill="var(--clock-copper)" /><circle r="3" fill="#172c37" />
        <text className="clock-dial__maker" y="182" textAnchor="middle">THE TICKTALE</text>
        <path d="M -52 199 H -8 M 8 199 H 52 M 0 195 L 4 199 L 0 203 L -4 199 Z" fill="none" stroke="currentColor" />
      </g>
    </svg>
    <div className="clock-dial__rotor">
      <img className="clock-dial__radial" src="/clock-lobby/circle-radial-whole.png" alt="" draggable={false} />
      <svg viewBox="-1000 -1000 2000 2000" focusable="false">
        <circle r="952" fill="none" stroke="var(--clock-metal)" strokeWidth="2" />
        <circle r="938" fill="none" stroke="var(--clock-metal)" strokeOpacity=".3" />
        <circle r="748" fill="none" stroke="var(--clock-metal)" strokeOpacity=".35" />
        {Array.from({ length: 120 }, (_, index) => {
          const angle = index * Math.PI / 60;
          const major = index % 10 === 0;
          const inner = major ? 899 : index % 5 === 0 ? 915 : 925;
          return <line key={index} x1={-Math.cos(angle) * inner} y1={Math.sin(angle) * inner}
            x2={-Math.cos(angle) * 946} y2={Math.sin(angle) * 946}
            stroke={major ? '#fff0bf' : '#bda675'} strokeWidth={major ? 3 : 1.3} />;
        })}
        {ROMAN.map((label, index) => {
          const angle = index * Math.PI / 6 - (vertical ? Math.PI / 2 : 0);
          return <g key={label} transform={`translate(${-Math.cos(angle) * 837} ${Math.sin(angle) * 837}) rotate(${-index * 30})`}>
            <text textAnchor="middle" dominantBaseline="central" className="clock-dial__numeral">{label}</text>
            <path d="M -5 77 L 0 70 L 5 77 L 0 84 Z" fill="var(--clock-copper)" />
          </g>;
        })}
      </svg>
    </div>
    <img className="clock-dial__hand" src="/clock-lobby/hand1.png" alt="" draggable={false} />
  </div>;
});
