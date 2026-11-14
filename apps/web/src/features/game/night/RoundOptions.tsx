import { useEffect, useRef } from 'react';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roleById } from '../../../shared/roles/catalog';
import { InformationCard } from './NightInformation';

export type RoundOption = { id: string; label: string; roleId?: string; disabled?: boolean };

export function RoundOptions({ options, selected, disabled = false, onChange, label, compact = false }: {
  options: RoundOption[]; selected?: string; disabled?: boolean; onChange(id: string): void; label: string; compact?: boolean;
}) {
  const latest = useRef(onChange);
  latest.current = onChange;
  const enabled = options.filter(option => !option.disabled);
  const only = enabled.length === 1 ? enabled[0]!.id : undefined;
  useEffect(() => {
    if (!disabled && only !== undefined && selected !== only) latest.current(only);
  }, [only, selected, disabled]);

  return <InformationCard label={label} className={`round-options${compact ? ' round-options--compact' : ''}`}>
    {options.map(option => <div className="information-card__item" role="listitem" key={option.id}>
      <button type="button" className={`information-token game-seat round-option game-seat--eligible${selected === option.id ? ' game-seat--selected' : ''}${option.roleId ? '' : ' information-token--value'}`}
        aria-label={option.label} aria-pressed={selected === option.id} disabled={disabled || option.disabled} onClick={() => onChange(option.id)}>
        {option.roleId ? <RoleIcon role={roleById(option.roleId)} /> : option.label}
      </button>
      {option.roleId && <span className="information-card__label">{option.label}</span>}
    </div>)}
  </InformationCard>;
}
