import { useCopy } from '../../../shared/i18n';
import type { ButtonHTMLAttributes } from 'react';
import { Check } from 'lucide-react';
import type { Seat } from '../../game/model';
import { playerName } from '../../game/text/playerName';

/** A physical seat is identified by its number and nickname, without any role information. */
export function LiveSeatButton({ seat, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { seat: Seat }) {
  const { t } = useCopy();
  const label = playerName(seat.number, seat.name);
  return <button type="button" className="live-seat" title={label} {...props}>
    <span className="live-seat__number" aria-hidden="true">{seat.number}</span>
    <span className="live-seat__copy">
      <span className="sr-only">{label}</span>
      <span className="live-seat__name" aria-hidden="true">{seat.name || t('玩家')}</span>
      {children}
    </span>
    {props['aria-checked'] && <Check className="live-seat__check" size={15} aria-hidden="true" />}
  </button>;
}
