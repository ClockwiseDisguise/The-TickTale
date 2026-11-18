import type { RoomMember, RoomSnapshot } from '../model';

export function roomMembersOf(snapshot: RoomSnapshot): RoomMember[] {
  if (snapshot.roomMembers) return snapshot.roomMembers;
  return snapshot.seats.flatMap(seat => seat.playerId
    ? [{ id: seat.playerId, name: seat.name ?? '', avatar: seat.avatar, seat: seat.number, host: false, storyteller: false, self: seat.id === snapshot.selfSeatId }]
    : []);
}
