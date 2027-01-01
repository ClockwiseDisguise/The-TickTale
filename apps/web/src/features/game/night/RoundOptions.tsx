import { useCopy } from '../../../shared/i18n';
import { AlignmentIcon } from './ActionIcon';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roleById } from '../../../shared/roles/catalog';
import { InformationCard } from './NightInformation';
import { TruthBadge } from '../selection/SelectionTokens';

export type RoundOption = { id: string; label: string; roleId?: string; alignment?: 'good' | 'evil' | 'neither'; disabled?: boolean; truthful?: boolean };

export function RoundOptions({ options, selected, disabled = false, onChange, label, compact = false }: {
  options: RoundOption[]; selected?: string; disabled?: boolean; onChange(id: string): void; label: string; compact?: boolean;
}) {
  const { t } = useCopy();
  return <InformationCard label={label} className={`round-options${compact ? ' round-options--compact' : ''}`}>
    {options.map(option => <div className="information-card__item" role="listitem" key={option.id}>
      <button type="button" className={`information-token game-seat round-option game-seat--eligible${selected === option.id ? ' game-seat--selected' : ''}${option.roleId ? '' : ' information-token--value'}${!option.roleId && option.label.length > 2 ? ' round-option--labelled' : ''}`}
        aria-label={option.truthful ? `${option.label}（真实结果）` : option.label} title={option.truthful ? t('真实结果') : undefined} aria-pressed={selected === option.id} disabled={disabled || option.disabled} onClick={() => onChange(option.id)}>
        {option.alignment ? option.alignment === 'neither' ? <span aria-hidden="true">＝</span> : <AlignmentIcon alignment={option.alignment} /> : option.roleId ? <RoleIcon role={roleById(option.roleId)} /> : <span>{option.label}</span>}
        {option.truthful && <TruthBadge />}
      </button>
      {(option.roleId || option.alignment) && <span className="information-card__label">{option.label}</span>}
    </div>)}
  </InformationCard>;
}
