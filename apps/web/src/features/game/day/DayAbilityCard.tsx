import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { MaskedAction, isMaskedAction, maskedActionAvailable, type MaskedActionKind } from '../amnesiac/MaskedAction';
import type { DayClaimCommand, RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { ClaimCard } from './ClaimCard';
import { isTableAction, tableDayActions, TableDayCard, type TableDayAction } from '../table-extras/DayActions';
import type { DayRecording } from './DayForm';
import { PUBLIC_CLAIM_ROLE_IDS, ownAlchemistGuess, unavailableReason, type PublicClaimRoleId } from './declarations';
import { isPrivateVisit, visitCompleted, visitWindow, PrivateVisit, VisitFields, type PrivateVisitKind } from './PrivateVisit';

export type DayAbilityKind = PrivateVisitKind | Exclude<PublicClaimRoleId, 'Damsel'> | 'DamselGuess' | MaskedActionKind | TableDayAction;

export function dayRole(kind: DayAbilityKind) {
  return kind === 'DamselGuess' ? 'Damsel' : kind;
}

export function lostDayAbilities(snapshot: RoomSnapshot, seat: number | undefined) {
  return snapshot.journal.some(({ audience, event }) => audience.kind === 'seat' && audience.seat === seat
    && event.type === 'information.received' && event.recipientSeat === seat
    && event.actualMessage.type === 'abilityState' && event.actualMessage.permanent);
}

/** The same seat's knowledge drives the player card and authorized in-person recording.
 * Never infer abilities from the storyteller's real identity or impairment flags. */
export function seatDayAbilityKinds(snapshot: RoomSnapshot): DayAbilityKind[] {
  if (snapshot.phase !== 'day' || !snapshot.myRole) return [];
  const primary = roomRoleById(snapshot.myRole.roleId);
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  if (!primary || !me?.playerId) return [];
  const candidates = new Set([primary.id, ...(snapshot.myRole.abilityRoleIds ?? []),
    ...(snapshot.myRole.abilityRoleId ? [snapshot.myRole.abilityRoleId] : [])]);
  const kinds: DayAbilityKind[] = [];
  if (lostDayAbilities(snapshot, me.number)) candidates.clear();
  kinds.push(...tableDayActions(snapshot, me, candidates));
  for (const id of candidates) {
    // A script request and an invited guess belong to the requesting demon.
    if (id === 'Xizi' || id === 'Shusheng' || id === 'Damsel') continue;
    if (isPrivateVisit(id)) {
      if (me.alive && !visitCompleted(snapshot, id) && visitWindow(snapshot, id)) kinds.push(id);
      continue;
    }
    const role = PUBLIC_CLAIM_ROLE_IDS.find(candidate => candidate === id);
    if (!role || role === 'Damsel' || unavailableReason(snapshot, role)) continue;
    if ((role === 'Alchemist' || role === 'Magician') && !ownAlchemistGuess(snapshot, role)) continue;
    if (role === 'Juggler' && !snapshot.dayAbilities?.some(a => a.role === 'juggler') && snapshot.round !== 1) continue;
    if (role === 'Slayer' && (!me.alive || snapshot.myRole.remaining === 0)) continue;
    kinds.push(role);
  }
  if (primary.category === 'minion' && snapshot.script?.roles.includes('Damsel') && !unavailableReason(snapshot, 'Damsel')) {
    kinds.push('DamselGuess');
  }
  for (const ability of snapshot.dayAbilities ?? []) {
    if (ability.remaining <= 0 || ability.usedToday) continue;
    if (candidates.size && isMaskedAction(ability.role) && maskedActionAvailable(snapshot, ability.role)) kinds.push(ability.role);
    if (ability.role === 'xiziDeath' && visitWindow(snapshot, 'Xizi')) kinds.push('Xizi');
    if (me.alive && ability.role === 'shusheng' && ability.guessRole === 'shusheng' && visitWindow(snapshot, 'Shusheng')) kinds.push('Shusheng');
  }
  return [...new Set(kinds)];
}

export function ownDayAbilityKinds(snapshot: RoomSnapshot): DayAbilityKind[] {
  return snapshot.viewer === 'player' ? seatDayAbilityKinds(snapshot) : [];
}

type DayCardProps = Pick<PanelProps, 'snapshot' | 'begin'> & { kind: DayAbilityKind }
  & ({ recording: DayRecording; send(command: DayClaimCommand): boolean }
    | { recording?: undefined; send: PanelProps['send'] });

export function DayAbilityCard(props: DayCardProps) {
  const { kind, snapshot, begin, recording, send } = props;
  if (isTableAction(kind)) return <TableDayCard kind={kind} snapshot={snapshot} begin={begin} send={send} recording={recording} />;
  if (isMaskedAction(kind)) return <MaskedAction kind={kind} snapshot={snapshot} begin={begin} recording={recording} send={send} />;
  if (isPrivateVisit(kind)) {
    return props.recording
      ? <VisitFields snapshot={snapshot} kind={kind} begin={begin} recording={props.recording}
          available={visitWindow(snapshot, kind)} submitVisit={send} />
      : <PrivateVisit snapshot={snapshot} send={props.send} begin={begin} kind={kind} />;
  }
  if ((kind === 'Alchemist' || kind === 'Magician') && !ownAlchemistGuess(snapshot, kind)) return null;
  return <ClaimCard entry="ability" role={kind === 'DamselGuess' ? 'Damsel' : kind} snapshot={snapshot}
    begin={begin} recording={recording} send={send} />;
}
