import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../motionPreference';
import { animate, designs, type LoadingDesign } from './loading-designs';
import './loading-dots.css';

const loadingDesigns = [...designs, 'pocket-watch'] as const;

function WatchVine() {
  return <g>
    <path d="M30 10C52 22 64-22 87-10C102-2 87 12 82 4C79-1 87-4 87 1
      M41 11C64 8 60 25 50 20C46 18 49 13 52 16M56 1Q74-11 75 2C76 11 65 9 68 3
      M89-9Q105 4 124 0M43 6Q39-15 52-15C62-15 57-4 52-8"/>
    <path fill="currentColor" stroke="none" d="M54 3Q55-10 73-20Q71-10 54 3M59 12Q70 11 81 18Q65 20 59 12
      M97-5Q104-12 117-10Q108-4 97-5M99 0Q106 2 112 8Q101 8 99 0M39-4Q32-11 39-21Q43-14 39-4"/>
    <path d="M67-13Q84-25 98-14M77 12Q86 16 96 8" opacity=".55"/>
    <circle cx="101" cy="-13" r="1"/>
    <path fill="currentColor" stroke="none" d="M123 0Q128-.6 129-4Q130-.6 135 0Q130.6 1 129 4Q128.4 1 123 0"/>
  </g>;
}

function PocketWatch() {
  return <span className="loading-watch" aria-hidden="true">
    <svg viewBox="-32 -32 64 64" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <g className="loading-watch__ornaments" opacity=".85">
        <WatchVine />
        <g transform="scale(-1 1)"><WatchVine /></g>
        <circle r="29"/>
        {Array.from({ length: 8 }, (_, i) => <path key={i} transform={`rotate(${45 * i})`}
          d="M-11-27Q-4-26 0-34Q4-26 11-27M-6-26L0-29 6-26"/>)}
        {[0, 180].map(angle => <path key={angle} transform={`rotate(${angle})`}
          d="M0-34Q-14-32-11-39Q-8-43-5-37M0-34Q14-32 11-39Q8-43 5-37M0-34L-3-41 0-49 3-41Z"/>)}
      </g>
      <circle r="25"/>
      <circle className="loading-watch__minutes" r="22" strokeDasharray=".6 2.28" opacity=".62"/>
      {Array.from({ length: 12 }, (_, i) => <path key={i} transform={`rotate(${30 * i})`} d="M0-23V-19"/>)}
      <g className="loading-watch__hand">
        <path d="M0 7V-17"/>
        <path fill="currentColor" d="M0-20L1.7-13 0-15-1.7-13Z"/>
        <circle cy="6" r="1.4"/>
      </g>
      <circle r="2" fill="currentColor"/>
    </svg>
  </span>;
}

function LoadingEmblem({ design }: { design: LoadingDesign }) {
  const ref = useRef<SVGSVGElement>(null);
  const clipId = useId();
  const reduced = useReducedMotion();
  const [id, , artwork, duration, ornament] = design;

  useLayoutEffect(() => {
    const svg = ref.current!;
    // 仅使用模块内的固定 SVG，多个眼睛同时出现时各自使用独立的裁剪路径。
    svg.innerHTML = '<g class="loading-emblem__sides">' + ornament + '</g>' +
      artwork.replaceAll('aperture', clipId);
    if (reduced) {
      animate(svg, id, .25);
      return;
    }
    let frame: number;
    const start = performance.now();
    const tick = (now: number) => {
      animate(svg, id, Math.max(0, now - start) / (duration * 1000));
      frame = requestAnimationFrame(tick);
    };
    tick(start);
    return () => cancelAnimationFrame(frame);
  }, [design, clipId, reduced]);

  return <span className="loading-emblem" aria-hidden="true">
    <svg ref={ref} data-design={id} viewBox="-50 -60 100 120" fill="none"
      stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
  </span>;
}

/** 延迟呈现首次加载反馈；数据到达后可立即卸载，不人为延长等待。 */
export function LoadingDots({ label = '正在加载…', className = '', fill = false, delayMs = 200 }: {
  label?: string; className?: string; fill?: boolean; delayMs?: number;
}) {
  const [visible, setVisible] = useState(delayMs <= 0);
  const [design] = useState(() => loadingDesigns[Math.floor(Math.random() * loadingDesigns.length)]!);
  useEffect(() => {
    if (delayMs <= 0) { setVisible(true); return; }
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return <div className={`loading-state${fill ? ' loading-state--fill' : ''} ${className}`}
    role={visible ? 'status' : undefined} aria-label={visible ? label : undefined}>
    <div className="loading-state__content" hidden={!visible}>
      {visible && (design === 'pocket-watch' ? <PocketWatch /> : <LoadingEmblem design={design} />)}
      <span className="loading-state__label">{label}</span>
    </div>
  </div>;
}
