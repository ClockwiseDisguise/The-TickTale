import { Sparkles, UserRound } from 'lucide-react';
import { roleById } from '../catalog';
import type { Role } from '../catalog';
import type { Seat } from '../model';
import { RoleIcon } from '../RoleIcon';
import { SeatPortrait } from '../StaticPanels';

export function PlayerToken({ seat, showRevealedRole = true, role = showRevealedRole ? roleById(seat?.revealedRole) : undefined }: { seat?: Seat; role?: Role; showRevealedRole?: boolean }) {
  return <span className={`information-token${seat ? ` game-seat${!seat.alive ? ' game-seat--dead' : ''}` : ''}`} aria-hidden="true">{seat ? <SeatPortrait seat={seat} role={role} avatars={!role} /> : <UserRound size={26} />}</span>;
}
export function CharacterToken({ roleId }: { roleId?: string | null }) {
  return <span className={`information-token${roleId ? ' game-seat' : ''}`} aria-hidden="true">{roleId ? <RoleIcon role={roleById(roleId)} size={56} /> : <Sparkles size={26} />}</span>;
}
export function ValueToken({ value }: { value: number | boolean }) {
  return <span className="information-token information-token--value game-seat" aria-hidden="true">{typeof value === 'boolean' ? value ? '是' : '否' : value}</span>;
}
