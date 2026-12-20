import type { CSSProperties } from 'react';
import type { Role } from '../../../shared/roles/catalog';
import type { Faction, Seat } from '../model';
import { GameText } from '../text/GameText';
import { playerName } from '../text/playerName';

export function SeatNumber({ number }: { number: number | string }) {
  return <><span className="seat-name__number">{number}</span><span className="sr-only">号</span></>;
}

export function SeatLabels({ seat, role, roleLabel, alignment, me = false, disabled = false, onClick, style }: {
  seat: Pick<Seat, 'number' | 'name'>;
  role?: Role;
  roleLabel?: string;
  alignment?: Faction;
  me?: boolean;
  disabled?: boolean;
  onClick?(): void;
  style?: CSSProperties;
}) {
  const title = `${playerName(seat.number, seat.name ?? '空座位')}${me ? '（我）' : ''}`;
  const name = <>
    <SeatNumber number={seat.number} />{' '}
    <span className="seat-name__text">{seat.name ?? '空座位'}</span>
    {me && <em>(我)</em>}
  </>;
  const displayedRole = role?.name ?? roleLabel;
  const alignmentText = alignment ? (alignment === 'good' ? '善良' : '邪恶') : undefined;
  return <div className="seat-labels" style={style}>
    {onClick
      ? <button className="seat-name" title={title} aria-label={title} onClick={onClick} disabled={disabled}>{name}</button>
      : <span className="seat-name" title={title}>{name}</span>}
    {displayedRole ? <span className={`seat-role seat-role--${role?.category ?? 'unknown'}`} title={alignmentText ? `${displayedRole} · ${alignmentText}` : displayedRole}>
      <GameText text={displayedRole} />{alignment && <> · <span className={`game-text game-text--${alignment}`}>{alignmentText}</span></>}
    </span> : alignment ? <span className="seat-role seat-role--unknown" title={alignmentText}>
      <span className={`game-text game-text--${alignment}`}>{alignmentText}</span>
    </span> : null}
  </div>;
}
