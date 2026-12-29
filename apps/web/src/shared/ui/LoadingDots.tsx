import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../motionPreference';
import type { LoadingDesign } from './loading-designs';
import { mountEmblem, randomDesign } from './loading-emblem';

function LoadingEmblem({ design }: { design: LoadingDesign }) {
  const ref = useRef<SVGSVGElement>(null);
  const clipId = useId();
  const reduced = useReducedMotion();
  useLayoutEffect(() => mountEmblem(ref.current!, design, clipId, reduced), [design, clipId, reduced]);

  return <span className="loading-emblem" aria-hidden="true">
    <svg ref={ref} viewBox="-50 -60 100 120" fill="none"
      stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
  </span>;
}

/** 延迟呈现首次加载反馈；数据到达后可立即卸载，不人为延长等待。 */
export function LoadingDots({ label = '正在加载…', className = '', fill = false, delayMs = 200 }: {
  label?: string; className?: string; fill?: boolean; delayMs?: number;
}) {
  const [visible, setVisible] = useState(delayMs <= 0);
  const [design] = useState(randomDesign);
  useEffect(() => {
    if (delayMs <= 0) { setVisible(true); return; }
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return <div className={`loading-state${fill ? ' loading-state--fill' : ''} ${className}`}
    role={visible ? 'status' : undefined} aria-label={visible ? label : undefined}>
    <div className="loading-state__content" hidden={!visible}>
      {visible && <LoadingEmblem design={design} />}
      <span className="loading-state__label">{label}</span>
    </div>
  </div>;
}
