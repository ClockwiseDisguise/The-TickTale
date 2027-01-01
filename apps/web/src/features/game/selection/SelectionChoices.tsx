import { useCopy } from '../../../shared/i18n';
import { playerName } from '../text/playerName';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { RoomSnapshot } from '../model';
import { isStoryteller } from '../model';
import { roleById } from '../../../shared/roles/catalog';
import { visibleSeatRole } from '../seats/visibleSeatRole';
import { selectionReady, type BeginSelection, type Selection } from './types';
import { CharacterToken, PlayerToken } from './SelectionTokens';

type ChoiceProps = {
  snapshot: RoomSnapshot;
  begin: BeginSelection;
  eligible: readonly string[];
  truthfulId?: string;
  selected?: readonly string[];
  count?: number;
  min?: number;
  allowedCounts?: readonly number[];
  requiredIds?: readonly string[];
  allowedGroups?: string[][];
  currentCandidates?: Selection['currentCandidates'];
  label: string;
  title?: string;
  decisionId?: string;
  roleField?: 'role' | 'perceivedRole';
  disabled?: boolean;
  onCancel?(): void;
  onChange(ids: string[]): void;
};

function Choice({ kind, begin, eligible, truthfulId, selected = [], count = 1, min = count, allowedCounts, requiredIds, allowedGroups, currentCandidates,
  label, title = label, decisionId, roleField, disabled = false, onChange, onCancel, connected, renderToken
}: Omit<ChoiceProps, 'snapshot'> & { kind: Selection['kind']; connected: boolean; renderToken(id: string | undefined, index: number): ReactNode }) {
  const { t, choose: choiceHint, label: localize } = useCopy();
  const descriptionId = useId();
  const candidates = [...new Set(eligible)].filter(id => !allowedGroups || allowedGroups.some(group => group.includes(id)));
  const valid: string[] = [];
  for (const id of selected) {
    if (valid.length < count && candidates.includes(id) && !valid.includes(id) &&
      (!allowedGroups || allowedGroups.some(group => group.includes(id) && valid.every(other => group.includes(other))))) valid.push(id);
  }
  const picks = valid;
  const request = { kind, count, min, allowedCounts, requiredIds, eligible: candidates, truthfulId, title: localize(title), decisionId, roleField, allowedGroups, currentCandidates };
  const latest = useRef({ request, disabled, onChange, picks, connected });
  latest.current = { request, disabled, onChange, picks, connected };
  const previous = selected.filter(Boolean);
  const needsUpdate = !disabled && (previous.length !== picks.length || previous.some((id, index) => id !== picks[index]));
  const updateKey = needsUpdate ? JSON.stringify([decisionId, roleField, kind, previous, picks]) : undefined;
  // Some callers publish drafts asynchronously. Notify once until their echoed value or the candidates change.
  const lastUpdate = useRef<string>(undefined);
  useEffect(() => {
    if (lastUpdate.current === updateKey) return;
    lastUpdate.current = updateKey;
    if (updateKey) latest.current.onChange(latest.current.picks);
  }, [updateKey]);

  function choose(trigger: HTMLButtonElement) {
    const initial = [...picks];
    const restore = onCancel;
    begin({
      ...request,
      trigger,
      initialSelected: picks,
      currentSelection: () => ({ selected: [...latest.current.picks], disabled: latest.current.disabled, eligible: [...latest.current.request.eligible], allowedGroups: latest.current.request.allowedGroups }),
      complete(ids) {
        const current = latest.current;
        if (current.disabled || current.request.decisionId !== decisionId) return;
        // Individual picks update the draft before it reaches a submittable count.
        if (selectionReady({ ...current.request, min: 0, allowedCounts: undefined, requiredIds: undefined, selected: ids })) current.onChange(ids);
      },
      cancel() {
        const current = latest.current;
        if (current.request.decisionId !== decisionId || current.request.roleField !== roleField) return;
        if (restore) restore();
        else if (!current.disabled || !current.connected) current.onChange(initial.filter(id => current.request.eligible.includes(id)));
      },
    });
  }

  const maximum = Math.min(count, candidates.length);
  const counts = allowedCounts?.filter(n => n > 0 && n <= maximum);
  const hint = disabled || !maximum || maximum < min || picks.length >= maximum || counts?.length === 0 ? undefined
    : choiceHint(kind === 'players', min, maximum, picks.length, counts);
  return <button type="button" className="information-card selection-choice" aria-label={localize(label)} aria-describedby={descriptionId} disabled={disabled || candidates.length < min} onClick={event => choose(event.currentTarget)}>
    <span id={descriptionId} className="information-card__items">{Array.from({ length: min < count && !allowedCounts ? Math.min(count, Math.max(1, min, picks.length + 1)) : count }, (_, index) => {
      const id = picks[index];
      const stateClass = id ? ' selection-choice__slot--selected' : !disabled && candidates.length > 0 && candidates.length >= min ? ' selection-choice__slot--eligible' : '';
      return <span key={index} className={`information-card__item selection-choice__slot${stateClass}`}>
        {renderToken(id, index)}
        {truthfulId && id === truthfulId && <span className="sr-only">{t('真实结果')}</span>}
      </span>;
    })}</span>
    {hint && <span className="selection-choice__hint">{hint}</span>}
  </button>;
}

export function PlayerSelection({ snapshot, selected = [], count = 1, label, truthfulId, ...props }: ChoiceProps) {
  const { slot, label: localize } = useCopy();
  const truth = isStoryteller(snapshot) ? truthfulId : undefined;
  return <Choice {...props} kind="players" count={count} selected={selected} truthfulId={truth} label={label} connected={snapshot.network.connection === 'connected'}
    renderToken={(id, index) => {
      const seat = snapshot.seats.find(seat => seat.id === id);
      return <>
        <PlayerToken seat={seat} role={seat ? visibleSeatRole(snapshot, seat) : undefined} avatars={!isStoryteller(snapshot)} truthful={!!truth && id === truth} />
        {seat ? <span className="information-card__label">{playerName(seat.number, seat.name)}</span>
          : <span className="sr-only">{count === 1 ? localize(label) : slot(true, index + 1)}</span>}
      </>;
    }} />;
}

/** Converts catalogue icons back to the caller's original role IDs. */
export function RoleSelection({ snapshot, eligible, selected = [], count = 1, label, onChange, currentCandidates, truthfulId, ...props }: ChoiceProps) {
  const icon = (id: string) => snapshot.roles.find(role => role.id === id || role.icon === id)?.icon ?? id;
  const { slot, label: localize } = useCopy();
  const truth = isStoryteller(snapshot) && truthfulId ? icon(truthfulId) : undefined;
  const originals = new Map(eligible.map(id => [icon(id), id]));
  return <Choice {...props} kind="roles" count={count} label={label} selected={selected.map(icon)} truthfulId={truth} eligible={[...originals.keys()]} connected={snapshot.network.connection === 'connected'}
    currentCandidates={currentCandidates && (state => currentCandidates(state).map(id => state.roles.find(role => role.id === id)?.icon ?? id))}
    onChange={ids => onChange(ids.map(id => originals.get(id)!))}
    renderToken={(id, index) => {
      const name = id ? snapshot.roles.find(role => role.id === id || role.icon === id)?.name ?? roleById(id)?.name ?? id : undefined;
      return <>
        <CharacterToken roleId={id} truthful={!!truth && id === truth} />
        <span className={name ? 'information-card__label' : 'sr-only'}>{name ? localize(name) : (count === 1 ? localize(label) : slot(false, index + 1))}</span>
      </>;
    }} />;
}
