import { useCopy } from '../../../shared/i18n';
import { Check } from 'lucide-react';
import type { Seat } from '../model';
import { playerName } from '../text/playerName';

/** Compact public seat choices. Never show a storyteller's true-role markers. */
export function DaySeats({ seats, label, selected, eligible, single, disabled, onPick, compact, missing = [] }: {
  seats: Seat[]; label: string; selected: string[]; eligible?: string[]; single?: boolean;
  disabled: boolean; onPick(id: string): void; compact?: boolean; missing?: string[];
}) {
  const { t } = useCopy();
  return <div className={compact ? 'day-seats day-seats--compact' : 'day-seats'} role={single ? 'radiogroup' : 'group'} aria-label={label}>
    {seats.map(seat => {
      const picked = selected.includes(seat.id);
      const absent = missing.includes(seat.id);
      const name = playerName(seat.number, seat.name);
      return <button type="button" key={seat.id} title={name} aria-label={name + (!seat.alive ? ' 已死亡' : '') + (absent ? ' 未答' : '')}
        className="day-seat" disabled={disabled || !!eligible && !eligible.includes(seat.id)} data-missing={absent || undefined}
        {...(single ? { role: 'radio', 'aria-checked': picked } : { 'aria-pressed': picked })}
        onClick={() => onPick(seat.id)}>
        <span className="day-seat__number">{seat.number}号{picked && <Check size={13} aria-hidden="true" />}</span>
        {!compact && <span className="day-seat__name">{absent ? '未答' : seat.name || t('玩家')}</span>}
        {!seat.alive && <span className="day-seat__dead" aria-hidden="true">亡</span>}
      </button>;
    })}
  </div>;
}
