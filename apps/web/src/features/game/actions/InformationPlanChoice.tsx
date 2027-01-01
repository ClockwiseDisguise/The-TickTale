import { useCopy, getCopy } from '../../../shared/i18n';
import { useEffect, useMemo, useState } from 'react';
import type { GameInformation, InformationOption } from '@ticktale/core';
import type { RoomSnapshot } from '../model';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import type { BeginSelection } from '../selection/types';
import { RoundOptions } from '../night/RoundOptions';
import { TruthBadge } from '../selection/SelectionTokens';
import { renderInformation } from '../journal/journalRendering';
import { playerName } from '../text/playerName';

type Picks = { players: number[]; role: string; secondRole: string };
const emptyPicks = (): Picks => ({ players: [], role: '', secondRole: '' });
function picks(message: GameInformation): Picks | undefined {
  switch (message.type) {
    case 'twoPlayersOneRole': return { players: message.players.map(player => player.seat), role: message.role, secondRole: '' };
    case 'playerRole': case 'executedRole': return { players: [message.player.seat], role: message.role, secondRole: '' };
    case 'dreamerRoles': return { players: [message.player.seat], role: message.goodRole, secondRole: message.evilRole };
    case 'kingRole': case 'roleInPlay': return { players: [], role: message.role, secondRole: '' };
    case 'noblePlayers': case 'dianxiaoerGuests': case 'knightPlayers': case 'demonKillerAmongTwo': return { players: message.players.map(player => player.seat), role: '', secondRole: '' };
    case 'balloonistPlayer': case 'bingbiPlayer': case 'stewardPlayer': case 'bountyHunterPlayer': case 'puzzlemasterDemon': case 'kingKnown': case 'choirboyDemon': return { players: [message.player.seat], role: '', secondRole: '' };
    default: return;
  }
}
const absent = (message: GameInformation) => ['noTownsfolk', 'noOutsiders', 'noMinions', 'noExecutionToday'].includes(message.type);
const samePlayers = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every(seat => b.includes(seat));
function compactLabel(message: GameInformation): string | undefined {
  if ('count' in message) return String(message.count);
  if ('yes' in message) return message.yes ? getCopy().t('是') : getCopy().t('否');
  if (message.type === 'qintianjianDirection') return message.direction === 'equal' ? '等距' : message.direction === 'clockwise' ? '顺时针' : '逆时针';
  if (message.type === 'shugenjaDirection') return message.direction === 'clockwise' ? '顺时针' : '逆时针';
  return;
}
export function hasCompactPlanChoices(options: readonly InformationOption[]): boolean {
  return options.length <= 20 && options.every(option => compactLabel(option.message) !== undefined);
}
export function hasTokenPlanChoices(options: readonly InformationOption[]): boolean {
  if (hasCompactPlanChoices(options) || options.every(({message}) => message.type === 'villageIdiotAlignment')) return true;
  const messages = options.filter(option => !absent(option.message));
  return !!messages.length && messages.every(option => !!picks(option.message))
    && new Set(messages.map(option => option.message.type)).size === 1;
}

/** Select visual slots, then resolve the exact server option. Partial drafts never author a message. */
export function InformationPlanChoice({ options, truth, selected, snapshot, begin, decisionId, disabled, onChange }: {
  options: readonly InformationOption[]; truth?: InformationOption; selected?: InformationOption; snapshot: RoomSnapshot;
  begin: BeginSelection; decisionId: string; disabled: boolean; onChange(id: string): void;
}) {
  const { t } = useCopy();
  const [draft, setDraft] = useState<Picks>(() => selected ? picks(selected.message) ?? emptyPicks() : emptyPicks());
  useEffect(() => {
    if (selected) setDraft(picks(selected.message) ?? emptyPicks());
  }, [selected?.id]);
  const rows = useMemo(() => options.flatMap(option => {
    const value = picks(option.message); return value ? [{ option, value }] : [];
  }), [options]);
  if (options.every(option => compactLabel(option.message) !== undefined)) return <RoundOptions compact label={t('实际告知')}
    options={options.map(option => ({ id: option.id, label: compactLabel(option.message)!, truthful: option === truth }))} selected={selected?.id} disabled={disabled} onChange={onChange} />;
  if (options[0]?.message.type === 'villageIdiotAlignment') {
    const target = options[0].message.player.seat;
    const id = snapshot.seats.find(seat => seat.number === target)?.id ?? String(target);
    return <div className="information-plan__slots">
      <PlayerSelection snapshot={snapshot} begin={begin} count={1} eligible={[id]} selected={[id]}
        label={t('查验对象')} decisionId={decisionId} disabled onChange={() => {}} />
      <RoundOptions label={t('告知阵营')} selected={selected?.id} disabled={disabled} onChange={onChange}
        options={options.flatMap(({id, message}) => message.type === 'villageIdiotAlignment'
          ? [{ id, alignment: message.alignment, label: message.alignment === 'good' ? t('善良') : t('邪恶'), truthful: id === truth?.id }] : [])} />
    </div>;
  }
  if (!rows.length) return null;
  const template = rows[0]!.value;
  const count = template.players.length;
  const allGroups = [...new Map(rows.map(row => [row.value.players.slice().sort((a,b) => a-b).join(','), row.value.players])).values()];
  const fixedPlayers = allGroups.length === 1;
  const players = fixedPlayers ? allGroups[0]! : draft.players;
  const playerRows = rows.filter(row => (!draft.role || row.value.role === draft.role) && (!draft.secondRole || row.value.secondRole === draft.secondRole));
  const playerGroups = [...new Map(playerRows.map(row => [row.value.players.slice().sort((a,b) => a-b).join(','), row.value.players])).values()];
  const seatId = (seat: number) => snapshot.seats.find(player => player.number === seat)?.id;
  const ids = (seats: readonly number[]) => seats.flatMap(seat => seatId(seat) ? [seatId(seat)!] : []);
  const roleRows = rows.filter(row => players.every(seat => row.value.players.includes(seat)));
  const roles = [...new Set(roleRows.map(row => row.value.role).filter(Boolean))];
  const secondRoles = [...new Set(roleRows.filter(row => !draft.role || row.value.role === draft.role).map(row => row.value.secondRole).filter(Boolean))];
  const noneSelected = !!selected && absent(selected.message);
  const trueRole = truth?.message.type === 'playerRole' || truth?.message.type === 'executedRole' ? truth.message.role : undefined;
  const truePlayer = truth?.message.type === 'choirboyDemon' ? seatId(truth.message.player.seat) : undefined;
  function update(next: Picks) {
    setDraft(next);
    const match = rows.find(row => samePlayers(row.value.players, next.players) && row.value.role === next.role && row.value.secondRole === next.secondRole);
    onChange(match?.option.id ?? '');
  }
  return <div className="information-plan__slots">
    <div className="information-plan__slot-row">
      {count > 0 && <PlayerSelection snapshot={snapshot} begin={begin} count={count} eligible={ids(playerGroups.flat())} allowedGroups={playerGroups.map(ids)}
        truthfulId={truePlayer}
        selected={ids(players)} label={fixedPlayers ? '本次告知的玩家' : `选择 ${count} 名玩家`} title={`选择告知的 ${count} 名玩家`} decisionId={decisionId}
        onCancel={() => update({ ...draft, players })}
        disabled={disabled || fixedPlayers || noneSelected} onChange={selectedIds => {
          const nextPlayers = selectedIds.flatMap(id => snapshot.seats.find(seat => seat.id === id)?.number ?? []);
          const compatible = rows.some(row => nextPlayers.every(seat => row.value.players.includes(seat)) && row.value.role === draft.role && row.value.secondRole === draft.secondRole);
          update({ players: nextPlayers, role: compatible ? draft.role : '', secondRole: compatible ? draft.secondRole : '' });
        }} />}
      {!!template.role && <RoleSelection snapshot={snapshot} begin={begin} eligible={roles} selected={draft.role ? [draft.role] : []}
        truthfulId={trueRole}
        label={template.secondRole ? t('选择善良角色') : t('选择告知角色')} title={template.secondRole ? '选择告知的善良角色' : t('选择告知角色')} decisionId={decisionId} disabled={disabled || noneSelected}
        onCancel={() => update({ ...draft, players })}
        onChange={([role = '']) => update({ players, role, secondRole: secondRoles.includes(draft.secondRole) && roleRows.some(row => row.value.role === role && row.value.secondRole === draft.secondRole) ? draft.secondRole : '' })} />}
      {!!template.secondRole && <RoleSelection snapshot={snapshot} begin={begin} eligible={secondRoles} selected={draft.secondRole ? [draft.secondRole] : []}
        onCancel={() => update({ ...draft, players })}
        label={t('选择邪恶角色')} title={t('选择告知的邪恶角色')} decisionId={decisionId} disabled={disabled || noneSelected} onChange={([secondRole = '']) => update({ players, role: draft.role, secondRole })} />}
    </div>
    {fixedPlayers && !template.role && !template.secondRole && !noneSelected && <button type="button" className="button button--secondary" disabled={disabled} aria-pressed={selected?.id === rows[0]!.option.id} onClick={() => onChange(selected?.id === rows[0]!.option.id ? '' : rows[0]!.option.id)}>{t('选择此组合')}</button>}
    {options.filter(option => absent(option.message)).map(option => <button key={option.id} type="button" className="button button--secondary night-empty-option"
      disabled={disabled} aria-pressed={selected?.id === option.id} aria-description={option === truth ? t('真实结果') : undefined}
      onClick={() => { setDraft(emptyPicks()); onChange(selected?.id === option.id ? '' : option.id); }}>
      {renderInformation(option.message, number => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name))}
      {option === truth && <TruthBadge />}
    </button>)}
  </div>;
}
