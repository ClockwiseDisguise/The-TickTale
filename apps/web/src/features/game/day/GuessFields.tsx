import { useCopy } from '../../../shared/i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { roleById } from '../../../shared/roles/catalog';
import { SelectionJournalButton } from '../journal/SelectionJournal';
import type { RoomSnapshot } from '../model';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { CharacterToken } from '../selection/SelectionTokens';
import type { BeginSelection } from '../selection/types';
import { DaySeats } from './DaySeats';
import { useDayField } from './DayForm';

type Pair = { id: string; roleId: string };
type Team = 'minion' | 'demon';
type Pick = { id: string; team: Team };
type Props = { snapshot: RoomSnapshot; disabled: boolean };
const empty = { id: '', roleId: '' };

export function useGuesses(snapshot: RoomSnapshot, limit: number, form: string) {
  const [rows, setRows] = useDayField<Pair[]>(form + ':rows:' + limit, []);
  const [teams, setTeams] = useDayField<Pick[]>(form + ':teams', []);
  const seats = snapshot.seats.filter(s => s.playerId).map(s => s.id);
  const complete = rows.filter(row => row.id && row.roleId);
  const ready = rows.length > 0 && rows.length <= limit && rows.every(row =>
    seats.includes(row.id) && snapshot.script?.roles.includes(row.roleId));
  return { rows, setRows, complete, ready, teams, setTeams, teamsReady: teams.length > 0 && teams.every(row => seats.includes(row.id)) };
}
type Draft = ReturnType<typeof useGuesses>;

export function JugglerFields({ snapshot, draft, limit, disabled, begin, roleLabel = '猜测角色' }: Props & {
  draft: Draft; limit: number; begin?: BeginSelection; roleLabel?: string;
}) {
  const { t } = useCopy();
  const [picker, setPicker] = useState<Parameters<BeginSelection>[0]>();
  const seats = snapshot.seats.filter(s => s.playerId);
  const { rows, setRows } = draft;
  const display = !disabled && rows.length < limit && rows.every(row => row.id && row.roleId) ? [...rows, empty] : rows;
  const container = useRef<HTMLDivElement>(null);
  const previousCount = useRef(display.length);
  useLayoutEffect(() => {
    if (display.length > previousCount.current && container.current) {
      const scroll = container.current.closest('.action-shell__choice') ?? container.current;
      const last = container.current.children[display.length - 1];
      const overflow = last ? last.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom : 0;
      if (overflow > 0) scroll.scrollTop += Math.ceil(overflow);
    }
    previousCount.current = display.length;
  }, [display.length]);
  function edit(index: number, patch: Partial<Pair>) {
    setRows(previous => {
      const next = [...previous];
      const row = { ...(next[index] ?? empty), ...patch };
      if (row.id || row.roleId) next[index] = row;
      else next.splice(index, 1);
      return next;
    });
  }
  const pick: BeginSelection = request => begin ? begin({ ...request, finishOnPick: true }) : setPicker(request);
  return <div ref={container} className="choice-rows guesses">
    {display.map((row, i) => <div className="guess-row" key={i}>
      <div className="information-plan__slot-row">
        <PlayerSelection snapshot={snapshot} begin={pick} label={i ? `第 ${i+1} 组玩家` : t('选择玩家')} disabled={disabled}
          eligible={seats.map(s => s.id)} selected={row.id ? [row.id] : []} onChange={([id = '']) => edit(i, { id })} />
        <RoleSelection snapshot={snapshot} begin={pick} label={i ? `第 ${i+1} 组角色` : roleLabel} disabled={disabled}
          eligible={snapshot.script?.roles ?? []} selected={row.roleId ? [row.roleId] : []} onChange={([roleId = '']) => edit(i, { roleId })} />
      </div>
      {!disabled && (row.id || row.roleId) && <button type="button" className="icon-button" aria-label={`移除第 ${i+1} 组`}
        onClick={() => setRows(rows.filter((_, index) => index !== i))}><X size={16} /></button>}
    </div>)}
    {picker && <Modal period="day" title={picker.kind === 'players' ? t('选择玩家') : roleLabel} onClose={() => setPicker(undefined)}
      headingAction={<SelectionJournalButton textOnly title={picker.title} />}>
      {picker.kind === 'players'
        ? <DaySeats label={t('选择玩家')} seats={seats} eligible={picker.eligible} selected={picker.initialSelected ?? []}
            disabled={disabled} onPick={id => { picker.complete([id]); setPicker(undefined); }} />
        : <div className="guess-options">{picker.eligible.map(id =>
          <button type="button" key={id} disabled={disabled} aria-pressed={picker.initialSelected?.includes(id)}
            onClick={() => { picker.complete([id]); setPicker(undefined); }}>
            <CharacterToken roleId={id} />{roleById(id)?.name}
          </button>
        )}</div>}
    </Modal>}
  </div>;
}

export function AlsaahirFields({ snapshot, draft, disabled }: Props & { draft: Draft }) {
  const { t } = useCopy();
  const { teams, setTeams } = draft;
  const seats = snapshot.seats.filter(seat => seat.playerId);
  return <div className="day-teams">{(['minion', 'demon'] as const).map(team => {
    const label = team === 'minion' ? t('爪牙') : t('恶魔');
    const selected = teams.filter(row => row.team === team).map(row => row.id);
    return <div key={team}>
      <strong>{label}（{selected.length}）</strong>
      <DaySeats compact seats={seats} label={label} selected={selected} disabled={disabled}
        onPick={id => setTeams(previous => {
          const others = previous.filter(row => row.id !== id);
          return selected.includes(id) ? others : [...others, { id, team }];
        })} />
    </div>;
  })}</div>;
}
