import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { LoadingAnimation } from '@ticktale/core';
import { useReducedMotion } from '../motionPreference';
import type { LoadingDesign } from './loading-designs';
import { mountEmblem, selectLoadingDesign } from './loading-emblem';

export const LoadingAnimationContext = createContext<LoadingAnimation | undefined>(undefined);

export function LoadingEmblem({ design, paused = false }: { design: LoadingDesign; paused?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const clipId = useId();
  const reduced = useReducedMotion() || paused;
  useLayoutEffect(() => mountEmblem(ref.current!, design, clipId, reduced), [design, clipId, reduced]);

  return <span className="loading-emblem" aria-hidden="true">
    <svg ref={ref} viewBox="-50 -60 100 120" fill="none"
      stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
  </span>;
}

export function PersonalLoadingEmblem() {
  const preference = useContext(LoadingAnimationContext);
  // 一次加载只抽取一次，进度或提示文字变化时保持当前图案。
  const [design] = useState(() => selectLoadingDesign(preference));
  return <LoadingEmblem design={design} />;
}

/** 延迟呈现首次加载反馈；数据到达后可立即卸载，不人为延长等待。 */
export function LoadingDots({ label = '正在加载…', className = '', fill = false, delayMs = 200 }: {
  label?: string; className?: string; fill?: boolean; delayMs?: number;
}) {
  const [visible, setVisible] = useState(delayMs <= 0);
  useEffect(() => {
    if (delayMs <= 0) { setVisible(true); return; }
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return <div className={`loading-state${fill ? ' loading-state--fill' : ''} ${className}`}
    role={visible ? 'status' : undefined} aria-label={visible ? label : undefined}>
    <div className="loading-state__content" hidden={!visible}>
      {visible && <PersonalLoadingEmblem />}
      <span className="loading-state__label">{label}</span>
    </div>
  </div>;
}
