import { useEffect, useState } from 'react';
import './loading-dots.css';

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
      <span className="loading-dots" aria-hidden="true"><i /><i /><i /></span>
      <span className="loading-state__label">{label}</span>
    </div>
  </div>;
}
