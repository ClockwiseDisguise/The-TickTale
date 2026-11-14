import { Armchair } from 'lucide-react';
import { roleById } from '../catalog';
import type { Role } from '../catalog';
import type { Seat } from '../model';
import { RoleIcon } from '../RoleIcon';
import { SeatPortrait } from '../StaticPanels';

export function PlayerToken({ seat, showRevealedRole = true, role = showRevealedRole ? roleById(seat?.revealedRole) : undefined, avatars = !role }: { seat?: Seat; role?: Role; showRevealedRole?: boolean; avatars?: boolean }) {
  return <span className={`information-token game-seat${seat ? !seat.alive ? ' game-seat--dead' : '' : ' game-seat--empty'}`} aria-hidden="true">{seat ? <SeatPortrait seat={seat} role={role} avatars={avatars} /> : <Armchair className="seat-empty-number" size={26} />}</span>;
}
export function CharacterToken({ roleId }: { roleId?: string | null }) {
  return <span className={`information-token game-seat${roleId ? '' : ' game-seat--empty'}`} aria-hidden="true">{roleId ? <RoleIcon role={roleById(roleId)} size={56} /> : <Armchair className="seat-empty-number" size={26} />}</span>;
}
export function ValueToken({ value }: { value: number | boolean }) {
  return <span className="information-token information-token--value game-seat" aria-hidden="true">{typeof value === 'boolean' ? value ? '是' : '否' : value}</span>;
}
