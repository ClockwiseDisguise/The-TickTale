import type { SeatLayout } from './seatLayout';
import './square-table.css';

// 桌面不占用座位的点击区域，投票只展示原有的公开信息。
export function SquareTabletop({ bounds, finished, actor, target, voter }: {
  bounds: NonNullable<SeatLayout['tabletop']>; finished: boolean;
  actor?: string; target?: string; voter?: string;
}) {
  const { x, y, width, height } = bounds;
  if (height < 60 || width < 90) return null;
  return <div className="square-tabletop" style={{ left: x, top: y, width, height }}>
    <svg className="square-dial" viewBox="-110 -110 220 220" aria-hidden="true" fill="none" stroke="currentColor">
      <circle r="94" /><circle r="90" strokeWidth=".5" /><circle r="76" strokeWidth=".75" />
      <circle r="83" strokeWidth="4" strokeDasharray="1 7.692" />
      {Array.from({ length: 12 }, (_, hour) => <path key={hour} transform={`rotate(${hour * 30})`}
        fill="currentColor" d="M0 -89 2 -83 0 -77 -2 -83Z" />)}
      {[0, 90, 180, 270].map(angle => <g key={angle} transform={`rotate(${angle})`}>
        <path d="M-11 -93 0 -104 11 -93 M-8 -72 0 -65 8 -72" />
        <path fill="currentColor" d="M0 -100 3 -96 0 -92 -3 -96Z" />
        <path d="M-11 -17 0 -63 11 -17 36 -36 17 -11" />
        <path fill="currentColor" opacity=".6" d="M0 0V-63L11 -17Z M0 0 36 -36 17 -11Z" />
      </g>)}
      <circle r="15" fill="var(--sheet)" /><circle r="9" /><circle r="3" fill="currentColor" />
    </svg>
    {actor && target && <div className="square-nomination">
      <strong>{actor} <span>提名</span> {target}</strong>
      {voter && <span>正在为 {voter} 计票</span>}
    </div>}
    {!finished && !actor && <div className="square-ornament" aria-hidden="true" />}
  </div>;
}
