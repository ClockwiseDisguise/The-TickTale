import { roleById } from '../catalog';
import type { NightAction, Seat, SecretSeat } from '../model';
import type { InformationChoice } from './types';

// Local demo service only. Production permissions come from the backend, including
// registration and misinformation rules; no UI component imports this module.
export const PAIR_INFORMATION_ROLES = ['Washerwoman', 'Librarian', 'Investigator'];
export function pairInformationDemoChoice(action: NightAction, seats: (Seat & SecretSeat)[], scriptRoles: string[]): InformationChoice {
  const players: InformationChoice['players'] = [action.targets[0] || null, action.targets[1] || null];
  const roleId = action.roleTargets[0] || null;
  const actor = seats.find(seat => seat.id === action.actorId);
  const occupied = seats.filter(seat => seat.playerId);
  const category = action.roleId === 'Librarian' ? 'outsider' : action.roleId === 'Investigator' ? 'minion' : 'townsfolk';
  const roles = scriptRoles.filter(id => roleById(id)?.category === category);
  const allowNone = action.roleId === 'Librarian' && (!!actor?.drunk || !!actor?.poisoned || !occupied.some(seat => roleById(seat.trueRole)?.category === 'outsider'));
  const combinations: [string, string, string][] = [];
  for (const first of occupied) for (const second of occupied) {
    if (first.id === second.id) continue;
    for (const role of roles) {
      if (actor?.drunk || actor?.poisoned || first.trueRole === role || second.trueRole === role) combinations.push([first.id, second.id, role]);
    }
  }
  const selected = [...players, roleId];
  const eligible = (slot: number) => [...new Set(combinations.filter(option => selected.every((value, index) => index === slot || !value || option[index] === value)).map(option => option[slot]!))];
  return { players, roleId, eligiblePlayers: [eligible(0), eligible(1)], eligibleRoles: eligible(2), allowNone, noneSelected: !!action.informationNone, ready: action.informationNone ? allowNone : selected.every(Boolean) && combinations.some(option => selected.every((value, index) => option[index] === value)) };
}
