import { useId, useRef, type ReactNode } from 'react';
import type { RoomSnapshot } from '../model';
import { isStoryteller } from '../model';
import { roleById } from '../../../shared/roles/catalog';
import { visibleSeatRole } from '../seats/visibleSeatRole';
import type { BeginSelection } from './types';
import { CharacterToken, PlayerToken } from './SelectionTokens';

type ChoiceProps = {
  snapshot: RoomSnapshot;
  begin: BeginSelection;
  eligible: readonly string[];
  selected?: readonly string[];
  count?: number;
  label: string;
  title?: string;
  decisionId?: string;
  roleField?: 'role' | 'perceivedRole';
  disabled?: boolean;
  onChange(ids: string[]): void;
};

function Choice({ label, count, disabled, onChoose, children }: {
  label: string; count: number; disabled: boolean; onChoose(): void; children: ReactNode;
}) {
  const descriptionId = useId();
  return <button type="button" className="information-choice selection-choice" aria-label={label} aria-describedby={descriptionId} disabled={disabled} onClick={onChoose}>
    <span id={descriptionId} className="selection-choice__slots" style={{ gridTemplateColumns: `repeat(${Math.min(3, count)}, minmax(0, 1fr))` }}>{children}</span>
  </button>;
}

/** Selection always uses the authorized candidates in the left seat table. */
export function PlayerSelection({ snapshot, begin, eligible, selected = [], count = 1, label, title = label, decisionId, disabled = false, onChange }: ChoiceProps) {
  const latest = useRef({ selected, eligible, count, decisionId, disabled, onChange });
  latest.current = { selected, eligible, count, decisionId, disabled, onChange };
  function updateSlot(index: number, id: string) {
    const current = latest.current;
    if (current.disabled || current.decisionId !== decisionId || index >= current.count || (id && (!current.eligible.includes(id)
      || current.selected.some((other, slot) => slot < current.count && slot !== index && other === id)))) return;
    current.onChange(Array.from({ length: current.count }, (_, slot) => slot === index ? id : current.selected[slot] ?? ''));
  }
  const slots = Array.from({ length: count }, (_, index) => {
    const seat = snapshot.seats.find(seat => seat.id === selected[index]);
    const slotLabel = count === 1 ? label : `选择第 ${index + 1} 名玩家`;
    const available = eligible.filter(id => !selected.some((other, slot) => slot < count && slot !== index && other === id));
    const choice = <Choice key={index} label={slotLabel} count={1} disabled={disabled || !available.length} onChoose={() => begin({
      kind: 'players', count: 1, eligible: available, title: count === 1 ? title : `${title} · 第 ${index + 1} 名玩家`, decisionId,
      complete: ids => {
        const id = ids[0];
        if (id) updateSlot(index, id);
      },
    })}><span className="selection-choice__slot">
        <PlayerToken seat={seat} role={seat ? visibleSeatRole(snapshot, seat) : undefined} avatars={!isStoryteller(snapshot)} />
        <span>{seat ? `${seat.number}号 · ${seat.name}` : count === 1 ? label : `第 ${index + 1} 名玩家`}</span>
      </span></Choice>;
    return count === 1 ? choice : <div className="information-slot" key={index}>
      {choice}
      {selected[index] && <button type="button" className="information-clear" aria-label={`清除第 ${index + 1} 名玩家`} disabled={disabled} onClick={() => updateSlot(index, '')}>清除</button>}
    </div>;
  });
  return count === 1 ? slots[0] : <div className="player-selection selection-choice selection-choice__slots" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${Math.min(3, count)}, minmax(0, 1fr))` }}>{slots}</div>;
}

/** Converts catalogue icons back to the caller's original role IDs. */
export function RoleSelection({ snapshot, begin, eligible, selected = [], count = 1, label, title = label, decisionId, roleField, disabled = false, onChange }: ChoiceProps) {
  const icon = (id: string) => snapshot.roles.find(role => role.id === id || role.icon === id)?.icon ?? id;
  return <Choice label={label} count={count} disabled={disabled || !eligible.length} onChoose={() => begin({
    kind: 'roles', count: Math.min(count, new Set(eligible.map(icon)).size), eligible: [...new Set(eligible.map(icon))], title, decisionId, roleField,
    complete: ids => onChange(ids.flatMap(id => { const original = eligible.find(role => icon(role) === id); return original ? [original] : []; })),
  })}>{Array.from({ length: count }, (_, index) => {
    const id = selected[index];
    const name = id ? snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? roleById(id)?.name ?? id : undefined;
    return <span className="selection-choice__slot" key={index}>
      <CharacterToken roleId={id ? icon(id) : undefined} />
      <span>{name ?? (count === 1 ? label : `第 ${index + 1} 个角色`)}</span>
    </span>;
  })}</Choice>;
}
