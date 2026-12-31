import type { SeatLayout } from './seatLayout';
import './square-table.css';

// 桌面不占用座位的点击区域，投票只展示原有的公开信息。
export function SquareTabletop({ bounds, actor, target, voter }: {
  bounds: NonNullable<SeatLayout['tabletop']>;
  actor?: string; target?: string; voter?: string;
}) {
  const { x, y, width, height } = bounds;
  if (!actor || !target || height < 60 || width < 90) return null;
  return <div className="square-tabletop" style={{ left: x, top: y, width, height }}>
    <div className="square-nomination">
      <strong>{actor} <span>提名</span> {target}</strong>
      {voter && <span>正在为 {voter} 计票</span>}
    </div>
  </div>;
}
