import { useState } from 'react';
import { UserRound } from 'lucide-react';
import type { RoomRole } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import type { Seat } from '../model';

export function SeatPortrait({ seat, role, avatars = true }: { seat: Pick<Seat, 'number' | 'name' | 'playerId' | 'avatar'>; role?: RoomRole; avatars?: boolean }) {
  const [failedAvatar, setFailedAvatar] = useState<string>();
  if (avatars && seat.playerId) return seat.avatar && failedAvatar !== seat.avatar
    ? <img src={seat.avatar} alt="" onError={() => setFailedAvatar(seat.avatar)} />
    : <UserRound className="seat-avatar-default" aria-hidden="true" />;
  return role ? <RoleIcon role={role} size={60} /> : seat.playerId ? <span className="seat-monogram">{seat.name?.slice(0, 1)}</span> : <span className="seat-empty-number">{seat.number.toString().padStart(2, '0')}</span>;
}
