import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { isStoryteller, type RoomSnapshot, type Seat } from '../model';

export function visibleSeatRole(snapshot: RoomSnapshot, seat: Seat) {
  const authorized = snapshot.grimoire?.state === 'viewing' ? snapshot.grimoire.players?.find(row => row.seat === seat.number) : undefined;
  if (authorized?.role === null) return undefined;
  const secret = isStoryteller(snapshot) ? snapshot.secretSeats.find(item => item.id === seat.id) : undefined;
  return roomRoleById(seat.revealedRole ?? secret?.trueRole ?? secret?.presetRole ?? seat.publicRole);
}
