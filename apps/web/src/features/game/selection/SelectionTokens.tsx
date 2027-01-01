import { useCopy } from '../../../shared/i18n';
import { Armchair } from 'lucide-react';
import { roomRoleById, type RoomRole } from '../../../shared/roles/roomCatalog';
import type { Seat } from '../model';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { AlignmentIcon } from '../night/ActionIcon';
import { SeatPortrait } from '../seats/SeatPortrait';

export function TruthBadge() {
  const { t } = useCopy();
  return <span className="round-option__truth" aria-hidden="true">{t('真')}</span>;
}

export function PlayerToken({ seat, showRevealedRole = true, role = showRevealedRole ? roomRoleById(seat?.revealedRole) : undefined, avatars = !role, truthful }: { seat?: Seat; role?: RoomRole; showRevealedRole?: boolean; avatars?: boolean; truthful?: boolean }) {
  return <span className={`information-token game-seat${seat ? !seat.alive ? ' game-seat--dead' : '' : ' game-seat--empty'}`} aria-hidden="true">
    {seat ? <SeatPortrait seat={seat} role={role} avatars={avatars} /> : <Armchair className="seat-empty-number" size={26} />}
    {truthful && <TruthBadge />}
  </span>;
}
export function CharacterToken({ roleId, truthful }: { roleId?: string | null; truthful?: boolean }) {
  return <span className={`information-token game-seat${roleId ? '' : ' game-seat--empty'}`} aria-hidden="true">{roleId ? <RoleIcon role={roomRoleById(roleId)} size={56} /> : <svg className="role-choice-placeholder seat-empty-number" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" focusable="false">
    <rect x="4.5" y="3" width="15" height="18" rx="2.5" />
    <circle cx="12" cy="9" r="2.25" />
    <path d="M8 17a4 4 0 0 1 8 0" />
  </svg>}{truthful && <TruthBadge />}</span>;
}
export function AlignmentToken({ alignment }: { alignment: 'good' | 'evil' }) {
  return <span className="information-token game-seat" aria-hidden="true"><AlignmentIcon alignment={alignment} size={56} /></span>;
}
