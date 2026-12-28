import { useEffect, useId, useState } from 'react';
import type { RoomSnapshot } from '../model';
import type { circularSeatLayout } from '../seats/seatLayout';
import { STORYTELLER_ID } from '../text/playerName';
import './nomination.css';

type Layout = ReturnType<typeof circularSeatLayout>;
const HANDS = {
  actor: { src: '/grimoire/clock-small.png', width: 120, tipY: 92, reach: .76 },
  target: { src: '/grimoire/clock-big.png', width: 67, tipY: 4, reach: 1 },
} as const;

/** Public snapshot only: this display never submits a vote or exposes a role. */
export function NominationDisplay({ snapshot, layout }: { snapshot: RoomSnapshot; layout: Layout }) {
  const nomination = snapshot.nomination;
  const result = snapshot.voteResults.at(-1);
  if (snapshot.phase !== 'day' || !['debate', 'vote', 'nominations', 'execution', 'complete'].includes(snapshot.dayStage) || (!nomination && !result)) return null;
  const targetId = nomination?.targetId ?? result?.targetId;
  // Older saved results omit actorId; the public nomination history is ordered.
  const actorId = nomination?.actorId ?? result?.actorId ?? snapshot.nominators.at(-1);
  // 说书人不占玩家座位，指针从首末两席之间出发，第一席先计票。
  const targetIndex = targetId === STORYTELLER_ID ? -0.5 : snapshot.seats.findIndex(seat => seat.id === targetId);
  if (targetIndex === -1 || layout.positions.length < 2) return null;
  return <NominationScene key={`${snapshot.round}:${actorId}:${targetId}`} snapshot={snapshot} layout={layout} targetIndex={targetIndex} actorId={actorId} />;
}

function NominationScene({ snapshot, layout, targetIndex, actorId }: { snapshot: RoomSnapshot; layout: Layout; targetIndex: number; actorId: string | undefined }) {
  const paletteId = useId().replaceAll(':', '');
  const { nomination, seats } = snapshot;
  const actor = seats.find(seat => seat.id === actorId);
  const voting = !!nomination && snapshot.dayStage === 'vote';
  const baseAngle = targetIndex * 360 / seats.length;
  // Accumulate forward steps, including the wrap at seat 1 and skipped empty seats.
  let angle = baseAngle;
  let previous = targetIndex;
  if (voting) for (const id of nomination.order.slice(0, nomination.cursor + 1)) {
    const next = seats.findIndex(seat => seat.id === id);
    if (next < 0) continue;
    angle += ((next - previous + seats.length) % seats.length) * 360 / seats.length;
    previous = next;
  }
  const [handAngle, setHandAngle] = useState(baseAngle);
  // Settle at the nominee even if an intermediate voter update was coalesced.
  // Retain completed turns, allowing for floating-point error at a full circle.
  useEffect(() => {
    setHandAngle(current => {
      if (nomination) return angle;
      const settled = baseAngle + Math.max(0, Math.ceil((current - baseAngle - 1e-6) / 360)) * 360;
      return Math.abs(settled - current) < 1e-6 ? current : settled;
    });
  }, [angle, baseAngle, nomination]);
  // Mean of equally spaced positions is the true circle center, also for odd counts.
  const center = layout.positions.reduce((sum, point) => ({ x: sum.x + point.x / seats.length, y: sum.y + point.y / seats.length }), { x: 0, y: 0 });
  const radius = Math.hypot(layout.positions[0]!.x - center.x, layout.positions[0]!.y - center.y);
  const reach = Math.max(0, radius - layout.seatSize / 2 + Math.min(6, layout.seatSize * .1));
  const actorAngle = Math.max(0, seats.findIndex(seat => seat.id === actor?.id)) * 360 / seats.length;
  const hand = (kind: 'actor' | 'target', rotation: number) => {
    // Official PNGs are 832px high and rotate around y=416. Their transparent
    // margins differ, so scale from the actual tip, retaining each image's shape.
    const asset = HANDS[kind];
    const scale = reach * asset.reach / (416 - asset.tipY);
    return <g className={`nomination-hand nomination-hand--${kind}`} style={{ transform: `rotate(${rotation}deg)` }}>
      <image href={asset.src} x={-asset.width * scale / 2} y={-416 * scale} width={asset.width * scale} height={832 * scale} filter={`url(#${paletteId}-${kind})`} />
    </g>;
  };

  return <div className="nomination-display" aria-hidden="true">
    <svg className="nomination-arrows" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
      <defs>
        {/* Recolor only RGB; the official silhouettes and alpha stay intact. */}
        <filter id={`${paletteId}-target`} colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values=".50 .04 .04 0 .30  .18 .10 .05 0 .20  .16 .04 .12 0 .22  0 0 0 1 0" />
        </filter>
        <filter id={`${paletteId}-actor`} colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values=".10 .08 .25 0 .16  .04 .10 .36 0 .23  .04 .06 .45 0 .31  0 0 0 1 0" />
        </filter>
      </defs>
      <g transform={`translate(${center.x} ${center.y})`}>
        {actor && hand('actor', actorAngle)}
        {hand('target', handAngle)}
      </g>
    </svg>
  </div>;
}
