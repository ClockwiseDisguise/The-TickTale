import { useCopy } from '../../../shared/i18n';
import type { CSSProperties } from 'react';
import type { RoomRole } from '../../../shared/roles/roomCatalog';
import type { Faction, Seat } from '../model';
import { GameText } from '../text/GameText';
import { playerName } from '../text/playerName';

export function SeatLabels({ seat, role, roleLabel, alignment, me = false, disabled = false, onClick, style }: {
  seat: Pick<Seat, 'number' | 'name' | 'guest'>;
  role?: RoomRole;
  roleLabel?: string;
  alignment?: Faction;
  me?: boolean;
  disabled?: boolean;
  onClick?(): void;
  style?: CSSProperties;
}) {
  const { t, label, seat: numberLabel } = useCopy();
  const title = `${playerName(seat.number, seat.name ?? t('空座位'))}${seat.guest ? '（游客）' : ''}${me ? t('（我）') : ''}`;
  const name = <>
    <span className="seat-name__text">{seat.name ?? t('空座位')}</span>
    {seat.guest && <em>{t('游客')}</em>}
    {me && <em>{t('(我)')}</em>}
  </>;

  const displayedRole = role ? label(role.name) : roleLabel;
  const alignmentText = alignment ? (alignment === 'good' ? t('善良') : t('邪恶')) : undefined;
  return <div className="seat-labels" style={style}>
    {onClick
      ? <button className="seat-name" title={title} aria-label={title} onClick={onClick} disabled={disabled}>
        <span className="seat-list-number">{seat.number}</span>{name}
      </button>
      : <span className="seat-name" title={title}><span className="seat-name__number">{numberLabel(seat.number)}</span>{' '}{name}</span>}
    {displayedRole ? <span className={`seat-role seat-role--${role?.category ?? 'unknown'}`} title={alignmentText ? `${displayedRole} · ${alignmentText}` : displayedRole}>
      <GameText text={displayedRole} />{alignment && <> · <span className={`game-text game-text--${alignment}`}>{alignmentText}</span></>}
    </span> : alignment ? <span className="seat-role seat-role--unknown" title={alignmentText}>
      <span className={`game-text game-text--${alignment}`}>{alignmentText}</span>
    </span> : null}
  </div>;
}
