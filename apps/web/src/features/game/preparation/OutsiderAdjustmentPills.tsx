import { useMemo } from 'react';
import type { RoomSnapshot } from '../model';
import { mergeOutsiderOptions, type MergedOutsiderOption } from './outsiderAdjustments';

export function OutsiderAdjustmentPills({ items = [], disabled, onApply }: {
  items?: RoomSnapshot['outsiderAdjustments'];
  disabled: boolean;
  onApply(assignments: MergedOutsiderOption['assignments']): void;
}) {
  const merged = useMemo(() => mergeOutsiderOptions(items), [items]);
  const allSelected = items.length > 0 && items.every(item => item.value !== undefined);
  const appliedSum = items.reduce((sum, item) => sum + (item.value ?? 0), 0);
  const activeTotal = allSelected ? appliedSum : undefined;

  const applyOption = (option: MergedOutsiderOption) => {
    if (activeTotal !== option.total) onApply(option.assignments);
  };

  if (!merged.length) return null;

  return <div className="outsider-adjust-bar" role="radiogroup" aria-label="调整外来者数量">
    <span className="outsider-adjust-bar__label">外来者调整</span>
    <div className="outsider-adjust-bar__pills">
      {merged.map(option => {
        const selected = activeTotal === option.total;
        const label = option.total === 0 ? '0' : option.total > 0 ? `+${option.total}` : String(option.total);
        return <button key={option.total} type="button" role="radio" aria-checked={selected}
          disabled={disabled}
          className={`outsider-adjust-pill${selected ? ' is-active' : ''}`}
          onClick={() => applyOption(option)}>
          {label}
        </button>;
      })}
    </div>
  </div>;
}
