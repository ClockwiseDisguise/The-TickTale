import { MoonStar, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RoomSnapshot } from '../model';
import { phaseLabel } from './phaseLabel';
import './room-phase.css';

export function RoomPhaseBadge({ snapshot, children }: { snapshot: RoomSnapshot; children?: ReactNode }) {
  const Icon = snapshot.phase === 'night' ? MoonStar : snapshot.phase === 'day' ? Sun : null;
  return <div className="room-phase" data-period={snapshot.phase}>
    <span>{Icon && <Icon className="room-phase__orb" size={14} aria-hidden="true" />}{phaseLabel(snapshot)}</span>
    {children}
  </div>;
}
