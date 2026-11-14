import { roleById } from '../../../shared/roles/catalog';
import { isStoryteller, type RoomSnapshot, type Seat } from '../model';

export function visibleSeatRole(snapshot: RoomSnapshot, seat: Seat) {
  const secret = isStoryteller(snapshot) ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
  return roleById(seat.revealedRole ?? secret?.trueRole ?? secret?.presetRole);
}
